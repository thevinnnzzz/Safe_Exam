-- ============================================================================
-- Student test case list: hidden inputs, no hidden outputs.
-- ----------------------------------------------------------------------------
-- Students now see every test case in the Test Cases tab. A hidden test case
-- exposes its input only; its expected output stays in the database and is
-- never sent to the browser. The `sample_tests` field still carries the
-- visible samples used by the Instructions panel and by Check Test Cases.
--
-- Safe to run more than once: the function is replaced.
-- ============================================================================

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
      -- Every test case, with the expected output of a hidden test withheld.
      'test_cases', case when q.question_type = 'programming' then (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'stdin', tc.stdin,
                 'expected_output', case when tc.is_sample then tc.expected_output else null end,
                 'is_sample', tc.is_sample) order by tc.position), '[]'::jsonb)
        from public.question_test_cases tc
        where tc.question_id = q.id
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
