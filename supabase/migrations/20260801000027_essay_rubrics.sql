-- ============================================================================
-- Essay rubrics
-- ----------------------------------------------------------------------------
--   questions.rubric : free-text grading criteria written by the teacher.
--                      Shown to students while they take the exam (via the
--                      "Rubric" button on essay questions) and to teachers
--                      when editing questions / viewing bank + exam detail.
--                      Never part of the model answer; safe to expose to the
--                      student taking the question.
-- ============================================================================

alter table public.questions
  add column if not exists rubric text;

-- ----------------------------------------------------------------------------
-- Student exam questions: include the rubric for essay questions only.
-- (Same signature/behaviour as the single-session version; additive field.)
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
      'choices', case when coalesce(q.question_type, 'multiple_choice') = 'essay' then '[]'::jsonb
        else (select coalesce(jsonb_agg(jsonb_build_object(
                  'id', c.id, 'content', c.content, 'position', c.position)
                  order by c.position), '[]'::jsonb)
                from public.choices c where c.question_id = q.id) end
    ) order by t.pos), '[]'::jsonb) into v_result
  from lateral jsonb_array_elements_text(v_se.question_order) with ordinality as t(qid, pos)
  join public.questions q on q.id = t.qid::uuid;

  return v_result;
end;
$$;

-- ----------------------------------------------------------------------------
-- Teacher exam detail: include the rubric so the editor can round-trip it.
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

-- ----------------------------------------------------------------------------
-- Teacher bank questions: include the rubric so the edit form can prefill it.
-- ----------------------------------------------------------------------------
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
