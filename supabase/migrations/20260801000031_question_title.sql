-- ============================================================================
-- Programming question titles.
-- ----------------------------------------------------------------------------
-- Teachers can give a programming question a short title (for example
-- "Calculate Student Grades"). Students see it above the problem statement.
-- Other question types ignore the column.
--
-- Safe to run more than once: the column is added only if missing and the
-- functions are replaced.
-- ============================================================================

alter table public.questions
  add column if not exists title text;

-- Student questions: expose the title for programming questions only.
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
      'title', case when q.question_type = 'programming' then q.title else null end,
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

-- Teacher exam detail: round-trip the title so the builder can edit it.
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
      'title', q.title,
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

-- Teacher bank questions: the editor needs the title.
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
      'title', q.title,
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

-- Result review: show the title for programming questions.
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
      'title', case when q.question_type = 'programming' then q.title else null end,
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
