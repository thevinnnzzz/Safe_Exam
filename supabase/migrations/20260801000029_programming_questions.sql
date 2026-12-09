-- ============================================================================
-- Programming questions (auto-graded by a cloud code runner)
-- ----------------------------------------------------------------------------
-- A programming question stores:
--   questions.programming_language : 'python' | 'java' | 'cpp' | 'c' | 'javascript'
--   questions.starter_code         : code shown to the student when it opens
--   question_test_cases            : stdin / expected stdout pairs, each marked
--                                    as sample (visible) or hidden (teacher only)
--
-- Grading is done by the `run-code` edge function, which calls a cloud runner
-- (no server of your own). It writes verified results to `code_runs`, and
-- fn_submit_exam converts the latest verified run into points. Students can
-- never write code_runs, so scores cannot be forged from the browser.
--
-- Status while files are missing:
--   * the student can always save code (fn_save_answer, like an essay)
--   * if no verified run exists at submit time the answer stays ungraded
--     (points null -> attempt "pending"), and the teacher grades it by hand.
-- ============================================================================

alter table public.questions
  add column if not exists programming_language text;
alter table public.questions
  add column if not exists starter_code text;

do $$
begin
  if exists (
    select 1 from pg_constraint
    where conname = 'questions_question_type_check'
  ) then
    alter table public.questions drop constraint questions_question_type_check;
  end if;
end $$;

alter table public.questions
  add constraint questions_question_type_check
  check (question_type in ('multiple_choice', 'essay', 'programming'));

create table if not exists public.question_test_cases (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.questions(id) on delete cascade,
  position int not null default 0,
  stdin text not null default '',
  expected_output text not null default '',
  is_sample boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists question_test_cases_question_idx
  on public.question_test_cases (question_id, position);

alter table public.question_test_cases enable row level security;

-- Verified judge results. Written only by the run-code edge function
-- (service role); never by a student.
create table if not exists public.code_runs (
  id uuid primary key default gen_random_uuid(),
  student_exam_id uuid not null references public.student_exams(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete cascade,
  student_user_id uuid not null references public.users(id) on delete cascade,
  language text not null,
  passed int not null default 0,
  total int not null default 0,
  earned numeric(8,2) not null default 0,
  verdict text,
  results jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists code_runs_attempt_question_idx
  on public.code_runs (student_exam_id, question_id, created_at desc);

alter table public.code_runs enable row level security;

-- ----------------------------------------------------------------------------
-- Teacher: replace the test cases of a question they own.
-- p_tests = [{ "stdin": "...", "expected_output": "...", "is_sample": true }]
-- ----------------------------------------------------------------------------
create or replace function public.fn_set_question_tests(p_question_id uuid, p_tests jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_teacher uuid := auth.uid();
  v_row jsonb;
  v_pos int := 0;
begin
  if public.auth_app_role() <> 'teacher' then
    raise exception 'Forbidden';
  end if;
  if not exists (
    select 1 from public.questions q where q.id = p_question_id and q.teacher_id = v_teacher
  ) then
    raise exception 'Forbidden';
  end if;

  delete from public.question_test_cases where question_id = p_question_id;

  for v_row in select * from jsonb_array_elements(coalesce(p_tests, '[]'::jsonb)) loop
    insert into public.question_test_cases (question_id, position, stdin, expected_output, is_sample)
    values (
      p_question_id,
      v_pos,
      coalesce(v_row->>'stdin', ''),
      coalesce(v_row->>'expected_output', ''),
      coalesce((v_row->>'is_sample')::boolean, false)
    );
    v_pos := v_pos + 1;
  end loop;
end;
$$;

-- ----------------------------------------------------------------------------
-- Autosave: programming code is saved exactly like an essay answer.
-- ----------------------------------------------------------------------------
create or replace function public.fn_save_answer(
  p_student_exam_id uuid,
  p_question_id uuid,
  p_choice_id uuid default null,
  p_time_spent int default 0,
  p_answer_text text default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_qtype text;
begin
  if public.auth_app_role() <> 'student' then
    raise exception 'Forbidden';
  end if;

  if not public.fn_session_valid() then
    raise exception 'SESSION_TAKEN: This account signed in on another device. Please sign in again on this device to continue.';
  end if;

  if not exists (
    select 1 from public.student_exams
    where id = p_student_exam_id and student_user_id = v_user_id and status = 'in_progress'
  ) then
    raise exception 'Exam session not active';
  end if;

  select question_type into v_qtype from public.questions where id = p_question_id;
  if v_qtype is null then
    raise exception 'Question not found';
  end if;

  if v_qtype in ('essay', 'programming') then
    insert into public.student_answers (student_exam_id, question_id, choice_id, answer_text, time_spent_seconds, is_correct, points_earned)
    values (p_student_exam_id, p_question_id, null, nullif(trim(coalesce(p_answer_text, '')), ''), coalesce(p_time_spent, 0), null, null)
    on conflict (student_exam_id, question_id)
    do update set
      choice_id = null,
      answer_text = excluded.answer_text,
      time_spent_seconds = excluded.time_spent_seconds,
      -- preserve manual grades: never overwrite graded points on autosave
      is_correct = case when student_answers.graded_at is not null then student_answers.is_correct else null end,
      points_earned = case when student_answers.graded_at is not null then student_answers.points_earned else null end,
      updated_at = now();
  else
    insert into public.student_answers (student_exam_id, question_id, choice_id, answer_text, time_spent_seconds, is_correct, points_earned)
    values (p_student_exam_id, p_question_id, p_choice_id, null, coalesce(p_time_spent, 0), null, null)
    on conflict (student_exam_id, question_id)
    do update set
      choice_id = excluded.choice_id,
      answer_text = null,
      time_spent_seconds = excluded.time_spent_seconds,
      is_correct = case when student_answers.graded_at is not null then student_answers.is_correct else null end,
      points_earned = case when student_answers.graded_at is not null then student_answers.points_earned else null end,
      updated_at = now();
  end if;
end;
$$;

-- ----------------------------------------------------------------------------
-- Student questions: adds the programming fields and the sample tests.
-- (Question/choice randomization behaviour is unchanged.)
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
      'programming_language', case when q.question_type = 'programming' then q.programming_language else null end,
      'starter_code', case when q.question_type = 'programming' then q.starter_code else null end,
      'sample_tests', case when q.question_type = 'programming' then (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'stdin', tc.stdin, 'expected_output', tc.expected_output) order by tc.position), '[]'::jsonb)
        from public.question_test_cases tc
        where tc.question_id = q.id and tc.is_sample
      ) else '[]'::jsonb end,
      'choices', case
        when coalesce(q.question_type, 'multiple_choice') in ('essay', 'programming') then '[]'::jsonb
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

-- ----------------------------------------------------------------------------
-- Teacher exam detail + bank questions: round-trip the programming fields and
-- the full test list (samples and hidden).
-- ----------------------------------------------------------------------------
create or replace function public.fn_teacher_exam_detail(p_exam_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_teacher uuid := auth.uid();
  v_exam jsonb;
  v_questions jsonb;
begin
  if public.auth_app_role() <> 'teacher' then
    raise exception 'Forbidden';
  end if;
  if not exists (select 1 from public.exams where id = p_exam_id and teacher_id = v_teacher) then
    raise exception 'Forbidden';
  end if;

  select to_jsonb(e) into v_exam from public.exams e where e.id = p_exam_id;

  select coalesce(jsonb_agg(jsonb_build_object(
      'id', q.id,
      'question_bank_id', q.question_bank_id,
      'content', q.content,
      'difficulty', q.difficulty,
      'category', q.category,
      'points', q.points,
      'explanation', q.explanation,
      'position', eq.position,
      'question_type', coalesce(q.question_type, 'multiple_choice'),
      'model_answer', q.model_answer,
      'rubric', q.rubric,
      'min_words', coalesce(q.min_words, 0),
      'max_words', q.max_words,
      'essay_keywords', coalesce(q.essay_keywords, '{}'),
      'essay_autograde', coalesce(q.essay_autograde, false),
      'programming_language', q.programming_language,
      'starter_code', q.starter_code,
      'test_cases', (select coalesce(jsonb_agg(jsonb_build_object(
                    'stdin', tc.stdin, 'expected_output', tc.expected_output, 'is_sample', tc.is_sample)
                    order by tc.position), '[]'::jsonb)
                  from public.question_test_cases tc where tc.question_id = q.id),
      'choices', (select coalesce(jsonb_agg(jsonb_build_object(
                    'id', c.id, 'content', c.content, 'is_correct', c.is_correct, 'position', c.position)
                    order by c.position), '[]'::jsonb)
                  from public.choices c where c.question_id = q.id)
    ) order by eq.position), '[]'::jsonb) into v_questions
  from public.exam_questions eq
  join public.questions q on q.id = eq.question_id
  where eq.exam_id = p_exam_id;

  return jsonb_build_object('exam', v_exam, 'questions', v_questions);
end;
$$;

create or replace function public.fn_teacher_bank_questions(p_bank_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_teacher uuid := auth.uid();
  v_questions jsonb;
begin
  if public.auth_app_role() <> 'teacher' then
    raise exception 'Forbidden';
  end if;
  if not exists (select 1 from public.question_bank where id = p_bank_id and teacher_id = v_teacher) then
    raise exception 'Forbidden';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
      'id', q.id,
      'question_id', q.id,
      'question_bank_id', q.question_bank_id,
      'content', q.content,
      'difficulty', q.difficulty,
      'category', q.category,
      'points', q.points,
      'explanation', q.explanation,
      'created_at', q.created_at,
      'question_type', coalesce(q.question_type, 'multiple_choice'),
      'model_answer', q.model_answer,
      'rubric', q.rubric,
      'min_words', coalesce(q.min_words, 0),
      'max_words', q.max_words,
      'essay_keywords', coalesce(q.essay_keywords, '{}'),
      'essay_autograde', coalesce(q.essay_autograde, false),
      'programming_language', q.programming_language,
      'starter_code', q.starter_code,
      'test_cases', (select coalesce(jsonb_agg(jsonb_build_object(
                    'stdin', tc.stdin, 'expected_output', tc.expected_output, 'is_sample', tc.is_sample)
                    order by tc.position), '[]'::jsonb)
                  from public.question_test_cases tc where tc.question_id = q.id),
      'choices', (select coalesce(jsonb_agg(jsonb_build_object(
                    'id', c.id, 'content', c.content, 'is_correct', c.is_correct, 'position', c.position)
                    order by c.position), '[]'::jsonb)
                  from public.choices c where c.question_id = q.id)
    ) order by q.created_at desc), '[]'::jsonb) into v_questions
  from public.questions q
  where q.question_bank_id = p_bank_id;

  return v_questions;
end;
$$;

-- ----------------------------------------------------------------------------
-- fn_submit_exam: adds programming answers. Points come from the latest
-- verified judge run (code_runs) - never from the browser payload.
-- ----------------------------------------------------------------------------
create or replace function public.fn_submit_exam(
  p_student_exam_id uuid,
  p_answers jsonb,
  p_time_used int
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_exam exams%rowtype;
  v_question_id uuid;
  v_qtype text;
  v_raw text;
  v_choice_id uuid;
  v_correct uuid;
  v_points int;
  v_text text;
  v_total int := 0;
  v_earned numeric(8,2) := 0;
  v_open_earned numeric(8,2) := 0;
  v_percent numeric;
  v_passed boolean;
  v_pending boolean := false;
  v_duration int;
  v_auto jsonb;
  v_run code_runs%rowtype;
  v_scored numeric(8,2);
begin
  if public.auth_app_role() <> 'student' then
    raise exception 'Forbidden';
  end if;

  if not public.fn_session_valid() then
    raise exception 'SESSION_TAKEN: This account signed in on another device. Please sign in again on this device to continue.';
  end if;

  select e.* into v_exam
  from public.student_exams se
  join public.exams e on e.id = se.exam_id
  where se.id = p_student_exam_id and se.student_user_id = v_user_id;

  if v_exam is null then
    raise exception 'Forbidden';
  end if;

  if not exists (
    select 1 from public.student_exams
    where id = p_student_exam_id and status in ('in_progress', 'time_up')
  ) then
    raise exception 'Exam already submitted';
  end if;

  v_duration := v_exam.duration_minutes * 60;

  for v_question_id in
    select t.qid::uuid
    from public.student_exams se
    join lateral jsonb_array_elements_text(se.question_order) as t(qid) on true
    where se.id = p_student_exam_id
  loop
    select question_type, coalesce(points, 0) into v_qtype, v_points
    from public.questions where id = v_question_id;
    v_qtype := coalesce(v_qtype, 'multiple_choice');
    v_total := v_total + coalesce(v_points, 0);
    v_raw := p_answers->>v_question_id::text;

    if v_qtype in ('essay', 'programming') then
      v_text := nullif(trim(coalesce(v_raw, '')), '');
      if v_text is not null then
        insert into public.student_answers
          (student_exam_id, question_id, choice_id, answer_text, is_correct, points_earned, time_spent_seconds, auto_graded)
        values (p_student_exam_id, v_question_id, null, v_text, null, null, 0, false)
        on conflict (student_exam_id, question_id) do update
        set answer_text = excluded.answer_text,
            choice_id = null,
            is_correct = case when student_answers.points_earned is not null then student_answers.is_correct else null end,
            points_earned = case when student_answers.points_earned is not null then student_answers.points_earned else null end,
            auto_graded = case when student_answers.points_earned is not null then student_answers.auto_graded else false end;
      else
        insert into public.student_answers
          (student_exam_id, question_id, choice_id, answer_text, is_correct, points_earned, time_spent_seconds)
        values (p_student_exam_id, v_question_id, null, null, null, null, 0)
        on conflict (student_exam_id, question_id) do update
        set answer_text = excluded.answer_text,
            choice_id = null;
      end if;

      -- programming: take points from the latest VERIFIED judge run only
      if v_qtype = 'programming' and v_text is not null then
        select * into v_run
        from public.code_runs cr
        where cr.student_exam_id = p_student_exam_id
          and cr.question_id = v_question_id
          and cr.student_user_id = v_user_id
        order by cr.created_at desc
        limit 1;

        if v_run.id is not null then
          v_scored := least(coalesce(v_run.earned, 0), coalesce(v_points, 0));
          update public.student_answers
          set points_earned = v_scored,
              is_correct = (v_scored >= coalesce(v_points, 0)),
              feedback = format('Auto-graded: %s of %s tests passed', v_run.passed, v_run.total),
              graded_by = null,
              graded_at = now(),
              auto_graded = true,
              updated_at = now()
          where student_exam_id = p_student_exam_id
            and question_id = v_question_id
            and points_earned is null;
        end if;
      end if;
    else
      v_choice_id := null;
      if v_raw is not null and v_raw <> '' then
        begin
          v_choice_id := v_raw::uuid;
        exception when others then
          v_choice_id := null;
        end;
      end if;

      select c.id into v_correct
      from public.choices c
      where c.question_id = v_question_id and c.is_correct
      limit 1;

      insert into public.student_answers
        (student_exam_id, question_id, choice_id, answer_text, is_correct, points_earned, time_spent_seconds)
      values
        (p_student_exam_id, v_question_id, v_choice_id, null,
         (v_choice_id is not null and v_choice_id = v_correct),
         case when v_choice_id is not null and v_choice_id = v_correct then v_points else 0 end,
         0)
      on conflict (student_exam_id, question_id) do update
      set choice_id = excluded.choice_id,
          answer_text = null,
          is_correct = excluded.is_correct,
          points_earned = excluded.points_earned;

      if v_choice_id is not null and v_choice_id = v_correct then
        v_earned := v_earned + coalesce(v_points, 0);
      end if;
    end if;
  end loop;

  v_auto := public.fn_autograde_attempt_essays(p_student_exam_id);

  select coalesce(sum(coalesce(sa.points_earned, 0)), 0),
         (count(*) filter (where sa.points_earned is null) > 0)
  into v_open_earned, v_pending
  from lateral jsonb_array_elements_text(
         (select question_order from public.student_exams where id = p_student_exam_id)
       ) with ordinality as t(qid, pos)
  join public.questions q on q.id = t.qid::uuid
  left join public.student_answers sa
    on sa.student_exam_id = p_student_exam_id and sa.question_id = q.id
  where coalesce(q.question_type, 'multiple_choice') in ('essay', 'programming');

  v_earned := v_earned + coalesce(v_open_earned, 0);

  v_percent := case when v_total > 0 then round((v_earned / v_total * 100)::numeric, 2) else 0 end;
  v_passed := case when v_pending then null
                   when v_total > 0 then v_percent >= v_exam.passing_score
                   else false end;

  update public.student_exams
  set status = 'submitted',
      submitted_at = now(),
      score = v_earned,
      score_percent = v_percent,
      passed = v_passed,
      grading_status = case when v_pending then 'pending' else 'complete' end,
      time_used_seconds = least(coalesce(p_time_used, 0), v_duration),
      is_online = false,
      last_active_at = now()
  where id = p_student_exam_id;

  insert into public.activity_logs
    (student_exam_id, student_user_id, exam_id, event_type, risk_points, meta)
  values (p_student_exam_id, v_user_id, v_exam.id, 'submitted', 0,
          jsonb_build_object('score', v_earned, 'percent', v_percent, 'total', v_total, 'pending_grading', v_pending));

  return (select to_jsonb(se) from public.student_exams se where se.id = p_student_exam_id);
end;
$$;

-- ----------------------------------------------------------------------------
-- Manual grading: open answers (essay + programming) can be graded/overridden.
-- ----------------------------------------------------------------------------
create or replace function public.fn_grade_essay_answer(
  p_student_exam_id uuid,
  p_question_id uuid,
  p_points numeric,
  p_feedback text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_teacher uuid := auth.uid();
  v_se student_exams%rowtype;
  v_exam exams%rowtype;
  v_qmax int;
  v_qtype text;
  v_total int := 0;
  v_earned numeric(8,2) := 0;
  v_pending_count int := 0;
  v_percent numeric;
  v_passed boolean;
begin
  if public.auth_app_role() <> 'teacher' then
    raise exception 'Forbidden';
  end if;

  select * into v_se from public.student_exams where id = p_student_exam_id;
  if v_se is null then
    raise exception 'Attempt not found';
  end if;

  select * into v_exam from public.exams where id = v_se.exam_id;
  if v_exam is null or v_exam.teacher_id <> v_teacher then
    raise exception 'Forbidden';
  end if;

  select points, question_type into v_qmax, v_qtype from public.questions where id = p_question_id;
  if v_qmax is null then
    raise exception 'Question not found';
  end if;
  if coalesce(v_qtype, 'multiple_choice') not in ('essay', 'programming') then
    raise exception 'Only essay or programming answers can be graded manually';
  end if;
  if p_points is null or p_points < 0 or p_points > v_qmax then
    raise exception 'Score must be between 0 and %', v_qmax;
  end if;

  update public.student_answers
  set points_earned = p_points,
      is_correct = (p_points >= v_qmax),
      feedback = nullif(trim(coalesce(p_feedback, '')), ''),
      graded_by = v_teacher,
      graded_at = now(),
      auto_graded = false,
      updated_at = now()
  where student_exam_id = p_student_exam_id and question_id = p_question_id;

  if not found then
    raise exception 'Answer not found — the student has not submitted this question yet';
  end if;

  select
    coalesce(sum(q.points), 0),
    coalesce(sum(coalesce(sa.points_earned, 0)), 0),
    count(*) filter (where coalesce(q.question_type, 'multiple_choice') in ('essay', 'programming') and sa.points_earned is null)
  into v_total, v_earned, v_pending_count
  from lateral jsonb_array_elements_text(v_se.question_order) with ordinality as t(qid, pos)
  join public.questions q on q.id = t.qid::uuid
  left join public.student_answers sa
    on sa.student_exam_id = p_student_exam_id and sa.question_id = q.id;

  v_percent := case when v_total > 0 then round((v_earned / v_total * 100)::numeric, 2) else 0 end;
  v_passed := case when v_pending_count > 0 then null
                   when v_total > 0 then v_percent >= v_exam.passing_score
                   else false end;

  update public.student_exams
  set score = v_earned,
      score_percent = v_percent,
      passed = v_passed,
      grading_status = case when v_pending_count > 0 then 'pending' else 'complete' end,
      last_active_at = now()
  where id = p_student_exam_id;

  return (select to_jsonb(se) from public.student_exams se where se.id = p_student_exam_id);
end;
$$;

-- ----------------------------------------------------------------------------
-- Teacher re-run: pending count covers programming answers too.
-- ----------------------------------------------------------------------------
create or replace function public.fn_autograde_student_exam(p_student_exam_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_teacher uuid := auth.uid();
  v_se student_exams%rowtype;
  v_exam exams%rowtype;
  v_auto jsonb;
  v_total int := 0;
  v_earned numeric(8,2) := 0;
  v_pending_count int := 0;
  v_percent numeric;
  v_passed boolean;
begin
  if public.auth_app_role() <> 'teacher' then
    raise exception 'Forbidden';
  end if;

  select * into v_se from public.student_exams where id = p_student_exam_id;
  if v_se is null then
    raise exception 'Attempt not found';
  end if;

  select * into v_exam from public.exams where id = v_se.exam_id;
  if v_exam is null or v_exam.teacher_id <> v_teacher then
    raise exception 'Forbidden';
  end if;

  v_auto := public.fn_autograde_attempt_essays(p_student_exam_id);

  select
    coalesce(sum(q.points), 0),
    coalesce(sum(coalesce(sa.points_earned, 0)), 0),
    count(*) filter (where coalesce(q.question_type, 'multiple_choice') in ('essay', 'programming') and sa.points_earned is null)
  into v_total, v_earned, v_pending_count
  from lateral jsonb_array_elements_text(v_se.question_order) with ordinality as t(qid, pos)
  join public.questions q on q.id = t.qid::uuid
  left join public.student_answers sa
    on sa.student_exam_id = p_student_exam_id and sa.question_id = q.id;

  v_percent := case when v_total > 0 then round((v_earned / v_total * 100)::numeric, 2) else 0 end;
  v_passed := case when v_pending_count > 0 then null
                   when v_total > 0 then v_percent >= v_exam.passing_score
                   else false end;

  update public.student_exams
  set score = v_earned,
      score_percent = v_percent,
      passed = v_passed,
      grading_status = case when v_pending_count > 0 then 'pending' else 'complete' end,
      last_active_at = now()
  where id = p_student_exam_id;

  return jsonb_build_object(
    'graded', coalesce((v_auto->>'graded')::int, 0),
    'pending', v_pending_count,
    'student_exam', (select to_jsonb(se) from public.student_exams se where se.id = p_student_exam_id)
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- Make the programming fields visible in result review (language only; the
-- code itself already comes back as answer_text).
-- ----------------------------------------------------------------------------
create or replace function public.fn_result_detail(p_student_exam_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_role text := public.auth_app_role();
  v_user_id uuid := auth.uid();
  v_se student_exams%rowtype;
  v_exam exams%rowtype;
  v_answers jsonb;
  v_risk jsonb;
  v_reveal boolean;
begin
  select * into v_se from public.student_exams where id = p_student_exam_id;
  if v_se is null then
    raise exception 'Not found';
  end if;

  if v_role = 'student' and v_se.student_user_id <> v_user_id then
    raise exception 'Forbidden';
  end if;
  if v_role = 'teacher' and not exists (
    select 1 from public.exams e where e.id = v_se.exam_id and e.teacher_id = v_user_id
  ) then
    raise exception 'Forbidden';
  end if;

  if not public.fn_session_valid() then
    raise exception 'SESSION_TAKEN: This account signed in on another device. Please sign in again on this device to continue.';
  end if;

  select * into v_exam from public.exams where id = v_se.exam_id;

  -- history hidden by the teacher: students cannot open the review at all
  if v_role = 'student' and coalesce(v_exam.allow_history, true) = false then
    raise exception 'HISTORY_HIDDEN: Your instructor has hidden the history for this exam.';
  end if;

  v_reveal := (v_role = 'teacher') or (v_role = 'student' and v_exam.allow_review);

  select coalesce(jsonb_agg(jsonb_build_object(
      'question_id', q.id,
      'content', q.content,
      'difficulty', q.difficulty,
      'category', q.category,
      'points', q.points,
      'explanation', case when v_reveal then q.explanation else null end,
      'question_type', coalesce(q.question_type, 'multiple_choice'),
      'model_answer', case when v_role = 'teacher' then q.model_answer else null end,
      'essay_keywords', case when v_role = 'teacher' then to_jsonb(coalesce(q.essay_keywords, '{}'::text[])) else '[]'::jsonb end,
      'essay_autograde', coalesce(q.essay_autograde, false),
      'programming_language', case when q.question_type = 'programming' then q.programming_language else null end,
      'min_words', coalesce(q.min_words, 0),
      'max_words', q.max_words,
      'choice_id', sa.choice_id,
      'answer_text', sa.answer_text,
      'feedback', case when v_reveal then sa.feedback else null end,
      'graded_at', sa.graded_at,
      'auto_graded', coalesce(sa.auto_graded, false),
      'is_correct', sa.is_correct,
      'points_earned', sa.points_earned,
      'time_spent_seconds', sa.time_spent_seconds,
      'choices', (select coalesce(jsonb_agg(jsonb_build_object(
                    'id', c.id, 'content', c.content,
                    'is_correct', case when v_reveal then c.is_correct else null end,
                    'position', c.position) order by c.position), '[]'::jsonb)
                  from public.choices c where c.question_id = q.id)
    ) order by t.pos), '[]'::jsonb) into v_answers
  from public.student_exams se
  join lateral jsonb_array_elements_text(se.question_order) with ordinality as t(qid, pos) on true
  join public.questions q on q.id = t.qid::uuid
  left join public.student_answers sa on sa.question_id = q.id and sa.student_exam_id = p_student_exam_id
  where se.id = p_student_exam_id;

  select to_jsonb(rs) into v_risk
  from public.risk_scores rs where rs.student_exam_id = p_student_exam_id;

  return jsonb_build_object(
    'student_exam', to_jsonb(v_se),
    'exam', to_jsonb(v_exam),
    'student', (select to_jsonb(u) from public.users u where u.id = v_se.student_user_id),
    'answers', coalesce(v_answers, '[]'::jsonb),
    'risk', coalesce(v_risk, '{}'::jsonb)
  );
end;
$$;
