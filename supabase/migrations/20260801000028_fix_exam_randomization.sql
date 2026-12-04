-- ============================================================================
-- Exam randomization fix (revision 2)
-- ----------------------------------------------------------------------------
-- Problems fixed:
--
--  1. randomize_choices was saved by the exam editor but never applied to
--     anything: no function ever built a per-student choice order, so every
--     student saw the author's order. Each attempt now freezes its own
--     choice_order (question_id -> [choice_id, ...]) next to question_order.
--
--  2. randomize_questions only ever applied when a NEW attempt row was
--     created. Any attempt already sitting in student_exams as 'in_progress'
--     — which is what both "Begin exam" and the automatic resume return — kept
--     its old order forever, so enabling the toggle after students had opened
--     the exam looked like it did nothing (and granting a retake does not help
--     while an attempt is still in progress).
--
--     fn_sync_attempt_randomization now reconciles an in-progress attempt with
--     the exam's CURRENT settings every time it is resumed (fn_start_exam and
--     fn_my_current_attempt):
--       * questions: shuffled when the setting is on and the stored order is
--         still the authored one; restored to the authored order when the
--         setting is off; stale orders (question set edited since) rebuilt.
--       * choices: shuffled snapshot created when the setting is on and no
--         snapshot exists yet; cleared when the setting is off.
--     Answers are stored by question id / choice id, so reordering never
--     touches saved answers and grading is unaffected. The question index is
--     only reset to 0 when the question order actually changes.
--
-- Safe to run more than once (idempotent).
-- ============================================================================

alter table public.student_exams
  add column if not exists choice_order jsonb;

comment on column public.student_exams.choice_order is
  'Frozen per-attempt choice order: {question_id: [choice_id, ...]} (possibly shuffled). Null = use the authored order.';

-- Whether the stored choice_order snapshot was actually shuffled. Attempts
-- written by the earlier revision could hold an unshuffled snapshot; this flag
-- lets the sync rebuild them once instead of trusting them forever.
alter table public.student_exams
  add column if not exists choices_randomized boolean not null default false;

-- ----------------------------------------------------------------------------
-- Build a choice_order snapshot for an exam. p_randomize = false keeps the
-- authored order.
-- ----------------------------------------------------------------------------
create or replace function public.fn_build_choice_order(p_exam_id uuid, p_randomize boolean)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_result jsonb := '{}'::jsonb;
  v_qid uuid;
  v_choices jsonb;
begin
  for v_qid in
    select eq.question_id from public.exam_questions eq where eq.exam_id = p_exam_id
  loop
    select coalesce(
             jsonb_agg(c.id order by case when p_randomize then random() end, c.position),
             '[]'::jsonb)
    into v_choices
    from public.choices c
    where c.question_id = v_qid;

    v_result := v_result || jsonb_build_object(v_qid::text, v_choices);
  end loop;

  return v_result;
end;
$$;

revoke all on function public.fn_build_choice_order(uuid, boolean) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- Make one in-progress attempt match the exam's current randomization flags.
-- Called on every resume; only writes when something actually needs to change.
-- ----------------------------------------------------------------------------
create or replace function public.fn_sync_attempt_randomization(p_student_exam_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_se public.student_exams%rowtype;
  v_exam public.exams%rowtype;
  v_qids uuid[];
  v_base jsonb;
  v_order jsonb;
  v_choice jsonb;
  v_base_set text[];
  v_order_set text[];
  v_order_changed boolean := false;
  v_choice_changed boolean := false;
  v_choice_randomized boolean := false;
begin
  select * into v_se from public.student_exams where id = p_student_exam_id;
  if v_se is null or v_se.status <> 'in_progress' then
    return;
  end if;

  select * into v_exam from public.exams where id = v_se.exam_id;
  if v_exam is null then
    return;
  end if;

  select coalesce(array_agg(qid), '{}'::uuid[]) into v_qids
  from (select eq.question_id as qid from public.exam_questions eq
        where eq.exam_id = v_se.exam_id order by eq.position) s;

  if coalesce(array_length(v_qids, 1), 0) = 0 then
    return;
  end if;

  v_base := to_jsonb(v_qids);
  v_order := coalesce(v_se.question_order, v_base);

  -- Rebuild a stale order (questions added/removed since the attempt started).
  select coalesce(array_agg(x order by x), '{}'::text[])
  into v_order_set
  from jsonb_array_elements_text(v_order) as s(x);

  select coalesce(array_agg(x::text order by x::text), '{}'::text[])
  into v_base_set
  from unnest(v_qids) as s(x);

  if v_order_set <> v_base_set then
    v_order := v_base;
  end if;

  if v_exam.randomize_questions then
    -- only shuffle an order that has not been shuffled yet; a stored shuffled
    -- order stays frozen for the rest of the attempt
    if v_order = v_base then
      -- ORDER BY must live inside the aggregate: a sort in a subquery is not
      -- guaranteed to survive planning when the outer query aggregates it.
      select jsonb_agg(qid order by random()) into v_order
      from unnest(v_qids) as s(qid);
    end if;
  else
    v_order := v_base;
  end if;

  v_order_changed := v_order is distinct from v_se.question_order;

  if v_exam.randomize_choices then
    if v_se.choice_order is null or not coalesce(v_se.choices_randomized, false) then
      v_choice := public.fn_build_choice_order(v_se.exam_id, true);
      v_choice_randomized := true;
    else
      v_choice := v_se.choice_order;
      v_choice_randomized := true;
    end if;
  else
    v_choice := null;
    v_choice_randomized := false;
  end if;

  v_choice_changed :=
    v_choice is distinct from v_se.choice_order
    or v_choice_randomized is distinct from coalesce(v_se.choices_randomized, false);

  if v_order_changed or v_choice_changed then
    update public.student_exams
    set question_order = v_order,
        choice_order = v_choice,
        choices_randomized = v_choice_randomized,
        current_question_index = case
          when v_order_changed then 0
          else v_se.current_question_index
        end
    where id = v_se.id;
  end if;
end;
$$;

revoke all on function public.fn_sync_attempt_randomization(uuid) from public, anon, authenticated;

-- One-time backfill: bring every attempt that is open right now in line with
-- its exam's settings, so the fix takes effect without waiting for a reload.
do $$
declare
  v_id uuid;
begin
  for v_id in select id from public.student_exams where status = 'in_progress' loop
    perform public.fn_sync_attempt_randomization(v_id);
  end loop;
end;
$$;

-- ----------------------------------------------------------------------------
-- fn_start_exam: same behavior as the retakes version, plus a frozen
-- choice_order for new attempts and a settings sync when resuming.
-- ----------------------------------------------------------------------------
create or replace function public.fn_start_exam(p_exam_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_exam exams%rowtype;
  v_qids uuid[];
  v_order jsonb;
  v_choice_order jsonb;
  v_se_id uuid;
  v_attempt int;
  v_existing int := 0;
  v_retakes int := 0;
begin
  if public.auth_app_role() <> 'student' then
    raise exception 'Forbidden';
  end if;

  if not public.fn_session_valid() then
    raise exception 'SESSION_TAKEN: This account signed in on another device. Please sign in again on this device to continue.';
  end if;

  if not exists (
    select 1 from public.exam_access
    where exam_id = p_exam_id and student_user_id = v_user_id
  ) then
    raise exception 'You are not assigned to this exam';
  end if;

  select * into v_exam from public.exams where id = p_exam_id for update;
  if v_exam is null or v_exam.status <> 'published' then
    raise exception 'Exam is not available';
  end if;
  if v_exam.start_time is not null and v_exam.start_time > now() then
    raise exception 'Exam has not started yet';
  end if;
  if v_exam.end_time is not null and v_exam.end_time < now() then
    raise exception 'Exam has ended';
  end if;

  -- resume the most recent in-progress attempt only (never consumes allowance)
  select se.id into v_se_id from public.student_exams se
  where se.exam_id = p_exam_id and se.student_user_id = v_user_id
    and se.status = 'in_progress'
  order by se.started_at desc nulls last
  limit 1;

  if v_se_id is not null then
    update public.student_exams
    set is_online = true, last_active_at = now()
    where id = v_se_id;

    -- apply randomization settings changed after this attempt was opened
    perform public.fn_sync_attempt_randomization(v_se_id);

    return (select to_jsonb(se) from public.student_exams se where se.id = v_se_id);
  end if;

  -- retake gate: the first attempt is free, further ones need grants
  select count(*) into v_existing
  from public.student_exams
  where exam_id = p_exam_id and student_user_id = v_user_id;

  select coalesce(retakes_allowed, 0) into v_retakes
  from public.exam_access
  where exam_id = p_exam_id and student_user_id = v_user_id;

  if v_existing >= 1 + coalesce(v_retakes, 0) then
    raise exception 'NO_RETAKE: This exam is already submitted. Ask your instructor to allow another attempt.';
  end if;

  select array_agg(qid) into v_qids
  from (select eq.question_id as qid from public.exam_questions eq
        where eq.exam_id = p_exam_id order by eq.position) s;

  if v_qids is null then
    raise exception 'Exam has no questions';
  end if;

  v_order := to_jsonb(v_qids);
  if v_exam.randomize_questions then
    select jsonb_agg(qid order by random()) into v_order
    from unnest(v_qids) as s(qid);
  end if;

  if v_exam.randomize_choices then
    v_choice_order := public.fn_build_choice_order(p_exam_id, true);
  else
    v_choice_order := null;
  end if;

  select coalesce(max(attempt_number), 0) + 1 into v_attempt
  from public.student_exams
  where exam_id = p_exam_id and student_user_id = v_user_id;

  insert into public.student_exams
    (exam_id, student_user_id, status, started_at, question_order, choice_order, choices_randomized,
     current_question_index, time_used_seconds, is_online, last_active_at, attempt_number)
  values
    (p_exam_id, v_user_id, 'in_progress', now(), v_order, v_choice_order, (v_choice_order is not null),
     0, 0, true, now(), v_attempt)
  returning id into v_se_id;

  insert into public.activity_logs
    (student_exam_id, student_user_id, exam_id, event_type, risk_points, meta)
  values (v_se_id, v_user_id, p_exam_id, 'started', 0, '{}'::jsonb);

  return (select to_jsonb(se) from public.student_exams se where se.id = v_se_id);
end;
$$;

-- ----------------------------------------------------------------------------
-- fn_my_current_attempt: same behavior plus the settings sync, so the exam
-- page's automatic resume also picks up randomization changes.
-- ----------------------------------------------------------------------------
create or replace function public.fn_my_current_attempt(p_exam_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_se_id uuid;
begin
  if public.auth_app_role() <> 'student' then
    raise exception 'Forbidden';
  end if;

  if not public.fn_session_valid() then
    raise exception 'SESSION_TAKEN: This account signed in on another device. Please sign in again on this device to continue.';
  end if;

  select se.id into v_se_id
  from public.student_exams se
  where se.exam_id = p_exam_id
    and se.student_user_id = v_user_id
    and se.status = 'in_progress'
  order by se.started_at desc nulls last
  limit 1;

  if v_se_id is null then
    return null;
  end if;

  update public.student_exams
  set is_online = true, last_active_at = now()
  where id = v_se_id;

  perform public.fn_sync_attempt_randomization(v_se_id);

  return (select to_jsonb(se) from public.student_exams se where se.id = v_se_id);
end;
$$;

-- ----------------------------------------------------------------------------
-- fn_student_exam_questions: serve the attempt's question order and, for
-- multiple-choice questions, the attempt's choice order (falling back to the
-- authored order when the attempt has no choice snapshot).
-- ----------------------------------------------------------------------------
create or replace function public.fn_student_exam_questions(p_student_exam_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_se student_exams%rowtype;
  v_exam exams%rowtype;
  v_result jsonb;
begin
  if public.auth_app_role() <> 'student' then
    raise exception 'Forbidden';
  end if;

  if not public.fn_session_valid() then
    raise exception 'SESSION_TAKEN: This account signed in on another device. Please sign in again on this device to continue.';
  end if;

  select * into v_se from public.student_exams
  where id = p_student_exam_id and student_user_id = v_user_id;

  if v_se is null then
    raise exception 'Forbidden';
  end if;

  select * into v_exam from public.exams where id = v_se.exam_id;
  if v_exam.status <> 'published' then
    raise exception 'Exam not available';
  end if;
  if v_exam.start_time is not null and v_exam.start_time > now() then
    raise exception 'Exam has not started yet';
  end if;
  if v_exam.end_time is not null and v_exam.end_time < now() then
    raise exception 'Exam has ended';
  end if;

  -- Last-chance sync: whichever path loaded this attempt, make sure it matches
  -- the exam's current randomization before serving questions.
  perform public.fn_sync_attempt_randomization(v_se.id);
  select * into v_se from public.student_exams where id = p_student_exam_id;

  select coalesce(jsonb_agg(jsonb_build_object(
      'exam_id', v_se.exam_id,
      'question_id', q.id,
      'position', t.pos,
      'points', q.points,
      'content', q.content,
      'difficulty', q.difficulty,
      'category', q.category,
      'explanation', null,
      'question_type', coalesce(q.question_type, 'multiple_choice'),
      'rubric', case when coalesce(q.question_type, 'multiple_choice') = 'essay' then q.rubric else null end,
      'min_words', coalesce(q.min_words, 0),
      'max_words', q.max_words,
      'choices', case
        when coalesce(q.question_type, 'multiple_choice') = 'essay' then '[]'::jsonb
        when jsonb_typeof(v_se.choice_order -> q.id::text) = 'array' then (
          select coalesce(jsonb_agg(jsonb_build_object(
                    'id', c.id, 'content', c.content, 'position', ct.pos)
                    order by ct.pos), '[]'::jsonb)
          from jsonb_array_elements_text(v_se.choice_order -> q.id::text)
               with ordinality as ct(cid, pos)
          join public.choices c on c.id = ct.cid::uuid
        )
        else (
          select coalesce(jsonb_agg(jsonb_build_object(
                    'id', c.id, 'content', c.content, 'position', c.position)
                    order by c.position), '[]'::jsonb)
          from public.choices c where c.question_id = q.id
        )
      end
    ) order by t.pos), '[]'::jsonb) into v_result
  from lateral jsonb_array_elements_text(v_se.question_order) with ordinality as t(qid, pos)
  join public.questions q on q.id = t.qid::uuid;

  return v_result;
end;
$$;

revoke all on function public.fn_student_exam_questions(uuid) from anon, public;
grant execute on function public.fn_student_exam_questions(uuid) to authenticated, service_role;

-- ----------------------------------------------------------------------------
-- Handy checks (run these yourself after applying):
--
--   -- are the toggles actually stored?
--   select id, title, randomize_questions, randomize_choices from public.exams;
--
--   -- what each attempt has frozen?
--   select se.id, u.full_name, se.status, se.question_order, se.choice_order
--   from public.student_exams se
--   join public.users u on u.id = se.student_user_id
--   order by se.started_at desc;
-- ----------------------------------------------------------------------------
