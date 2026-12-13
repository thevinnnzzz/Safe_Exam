import { getStoredUser, getSupabase, getToken } from '@/lib/supabase'
import { downloadCSV, downloadText } from '@/lib/utils'
import type {
  ActivityLog,
  CodeRunResult,
  Course,
  Exam,
  ExamQuestionPublic,
  QuestionBank,
  QuestionTestCase,
  RiskScore,
  StudentAnswer,
  StudentExam,
  UserProfile,
} from '@/lib/types'

/**
 * PostgREST errors arrive as plain objects ({ message, details, hint, code }),
 * NOT Error instances — so `err instanceof Error` checks and SESSION_TAKEN /
 * HISTORY_HIDDEN message matching silently failed everywhere. Normalize to a
 * real Error carrying the backend's message.
 */
export function toError(error: unknown, fallback: string): Error {
  if (error instanceof Error) return error
  const err = error as { message?: unknown; details?: unknown; hint?: unknown } | null | undefined
  const message = [err?.message, err?.details, err?.hint]
    .filter((part): part is string => typeof part === 'string' && part.length > 0)
    .join(' — ')
  return new Error(message || fallback)
}

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await getSupabase().rpc(fn, args)
  if (error) throw toError(error, `Request ${fn} failed.`)
  return data as T
}

async function single<T>(query: PromiseLike<{ data: T | null; error: unknown }>): Promise<T> {
  const { data, error } = await query
  if (error) throw toError(error, 'Request failed.')
  if (!data) throw new Error('Record not found')
  return data
}

// ---------------------------------------------------------------------------
// Auth / profiles
// ---------------------------------------------------------------------------

export const apiProfile = {
  async me(): Promise<UserProfile | null> {
    return null
  },
}

// ---------------------------------------------------------------------------
// Student API
// ---------------------------------------------------------------------------

export const studentApi = {
  async availableExams(): Promise<Exam[]> {
    const userId = getStoredUser()?.id
    const { data: access, error: accessError } = await getSupabase()
      .from('exam_access')
      .select('exam_id, retakes_allowed')
      .eq('student_user_id', userId ?? '')
    if (accessError) throw toError(accessError, 'Request failed.')
    const ids = (access ?? []).map((row) => row.exam_id)
    const retakesByExam = new Map<string, number>(
      (access ?? []).map((row) => [row.exam_id as string, (row.retakes_allowed as number | null) ?? 0]),
    )
    if (ids.length === 0) return []
    const { data, error } = await getSupabase()
      .from('exams')
      .select('id, title, description, course_id, status, start_time, end_time, duration_minutes, passing_score, course:courses(name)')
      .eq('status', 'published')
      .in('id', ids)
      .order('created_at', { ascending: false })
    if (error) throw toError(error, 'Request failed.')
    return (data ?? []).map((row) => ({
      ...row,
      course_name: (row.course as unknown as { name?: string } | null | undefined)?.name ?? null,
      retakes_allowed: retakesByExam.get((row as { id: string }).id) ?? 0,
    })) as unknown as Exam[]
  },

  async myExamAttempts(): Promise<StudentExam[]> {
    const normalize = (rows: unknown) =>
      ((rows ?? []) as unknown[]).map((row) => {
        const r = row as Record<string, unknown> & { exam?: unknown }
        return { ...r, exam: r.exam ?? undefined }
      }) as unknown as StudentExam[]
    try {
      const { data, error } = await getSupabase()
        .from('student_exams')
        .select('id, exam_id, student_user_id, attempt_number, status, started_at, submitted_at, time_used_seconds, score, score_percent, passed, risk_score, is_online, last_active_at, exam:exams(id, title, allow_history, show_score_after, allow_review)')
        .order('updated_at', { ascending: false })
      if (error) throw toError(error, 'Request failed.')
      return normalize(data)
    } catch (err) {
      // Graceful degradation: if the DB predates newer migrations (missing
      // exams.allow_history or student_exams.updated_at columns), fall back
      // to the legacy shape/ordering instead of breaking history/dashboard
      // entirely. Missing flags default to visible, matching old behavior.
      const message = err instanceof Error ? err.message : ''
      if (!/allow_history|show_score_after|allow_review|updated_at/i.test(message)) throw err
      const { data, error } = await getSupabase()
        .from('student_exams')
        .select('id, exam_id, student_user_id, attempt_number, status, started_at, submitted_at, time_used_seconds, score, score_percent, passed, risk_score, is_online, last_active_at, exam:exams(id, title)')
        .order('started_at', { ascending: false })
      if (error) throw toError(error, 'Request failed.')
      return normalize(data)
    }
  },

  async startExam(examId: string): Promise<StudentExam> {
    return rpc<StudentExam>('fn_start_exam', { p_exam_id: examId })
  },

  /** Single-session heartbeat: true while this device still owns the login. */
  async sessionStatus(): Promise<{ valid: boolean; reason?: string }> {
    try {
      const data = await rpc<{ valid: boolean; reason?: string }>('fn_my_session_status', {})
      if (data && typeof data.valid === 'boolean') return data
      return { valid: true }
    } catch {
      // Backend predates the single-session migration (or a network blip):
      // never lock the student out on an unknown error.
      return { valid: true }
    }
  },

  async currentAttempt(examId: string): Promise<StudentExam | null> {
    return rpc<StudentExam | null>('fn_my_current_attempt', { p_exam_id: examId })
  },

  async fetchExamQuestions(studentExamId: string): Promise<ExamQuestionPublic[]> {
    return rpc<ExamQuestionPublic[]>('fn_student_exam_questions', { p_student_exam_id: studentExamId })
  },

  async saveAnswer(studentExamId: string, questionId: string, choiceId: string | null, timeSpent: number, answerText?: string | null) {
    await rpc('fn_save_answer', {
      p_student_exam_id: studentExamId,
      p_question_id: questionId,
      p_choice_id: choiceId,
      p_time_spent: timeSpent,
      p_answer_text: answerText ?? null,
    })
  },

  async updateProgress(studentExamId: string, payload: Record<string, unknown>) {
    await rpc('fn_update_progress', { p_student_exam_id: studentExamId, p_payload: payload })
  },

  async logEvent(studentExamId: string, eventType: string, meta: Record<string, unknown> = {}) {
    await rpc('fn_log_event', { p_student_exam_id: studentExamId, p_event_type: eventType, p_meta: meta })
  },

  /** Attach how many seconds the student stayed out of fullscreen to the saved exit event. */
  async fullscreenReturn(studentExamId: string, exitAt: string, seconds: number) {
    await rpc('fn_record_fullscreen_return', {
      p_student_exam_id: studentExamId,
      p_exit_at: exitAt,
      p_seconds: Math.max(0, Math.round(seconds)),
    })
  },

  async submitExam(studentExamId: string, answers: Record<string, string | null>, timeUsed: number): Promise<StudentExam> {
    return rpc<StudentExam>('fn_submit_exam', {
      p_student_exam_id: studentExamId,
      p_answers: answers,
      p_time_used: timeUsed,
    })
  },

  /**
   * Run a programming answer on the cloud code runner.
   * mode 'run' executes the code once with the student's own stdin;
   * mode 'sample' checks every test without grading or storing anything;
   * hidden tests return a verdict but no output. mode 'grade' runs every test
   * and records the verified result, which the server uses for the score.
   */
  async runCode(
    studentExamId: string,
    questionId: string,
    source: string,
    mode: 'run' | 'sample' | 'grade',
    stdin = '',
  ): Promise<CodeRunResult> {
    const token = getToken()
    const url = `${import.meta.env.VITE_SUPABASE_URL as string}/functions/v1/run-code`
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: import.meta.env.VITE_SUPABASE_ANON_KEY as string,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ student_exam_id: studentExamId, question_id: questionId, source, mode, stdin }),
    })
    const data = (await res.json().catch(() => ({}))) as CodeRunResult & { message?: string }
    if (!res.ok) throw new Error(data?.message ?? 'Could not run the code.')
    return data
  },

  async getResult(studentExamId: string) {
    return rpc('fn_result_detail', { p_student_exam_id: studentExamId })
  },

  async myActivity(studentExamId: string): Promise<ActivityLog[]> {
    const { data, error } = await getSupabase()
      .from('activity_logs')
      .select('*')
      .eq('student_exam_id', studentExamId)
      .order('created_at', { ascending: false })
      .limit(100)
    if (error) throw toError(error, 'Request failed.')
    return (data ?? []) as ActivityLog[]
  },

  async myAnswers(studentExamId: string): Promise<Pick<StudentAnswer, 'question_id' | 'choice_id' | 'answer_text' | 'time_spent_seconds'>[]> {
    const { data, error } = await getSupabase()
      .from('student_answers')
      .select('question_id, choice_id, answer_text, time_spent_seconds')
      .eq('student_exam_id', studentExamId)
    if (error) throw toError(error, 'Request failed.')
    return (data ?? []) as Pick<StudentAnswer, 'question_id' | 'choice_id' | 'answer_text' | 'time_spent_seconds'>[]
  },

  async exam(id: string): Promise<Exam> {
    const { data, error } = await getSupabase().from('exams').select('*').eq('id', id).maybeSingle()
    if (error) throw toError(error, 'Request failed.')
    if (!data) throw new Error('Exam not found')
    return data as Exam
  },
}

// ---------------------------------------------------------------------------
// Export exam answers (CSV/TXT)
// ---------------------------------------------------------------------------

interface ExportAnswerQuestion {
  question_id: string
  question_position: number
  question_content: string
  question_type: string
  question_difficulty: string
  question_category: string | null
  question_points: number
  question_explanation: string | null
  question_model_answer: string | null
  question_min_words: number
  question_max_words: number | null
  essay_keywords: string[]
  essay_autograde: boolean
  choice_id: string | null
  answer_text: string | null
  choice_content: string | null
  correct_choice_content: string | null
  is_correct: boolean | null
  points_earned: number | null
  points_possible: number
  feedback: string | null
  graded_at: string | null
  auto_graded: boolean
  time_spent_seconds: number
}

interface ExportAnswerStudent {
  student_exam_id: string
  student_id: string
  full_name: string
  email: string | null
  section: string | null
  attempt_number: number
  status: string
  started_at: string | null
  submitted_at: string | null
  time_used_seconds: number
  score: number | null
  score_percent: number | null
  passed: boolean | null
  risk_score: number
  risk_level: string
  risk_violation_questions: string
  risk_fullscreen_away: string
  answers: ExportAnswerQuestion[]
}

interface ExportAnswerPayload {
  exam: { id: string; title: string }
  students: ExportAnswerStudent[]
}

type ExportColumnValue = string | number | boolean | null | undefined

const yesNo = (value: boolean | null) =>
  value === null || value === undefined ? '' : value ? 'Yes' : 'No'

/**
 * Soft-wrap long free text at word boundaries so a cell renders on multiple
 * lines in Excel (row auto-fit), matching how the Question column displays.
 * Existing line breaks (writer-authored paragraphs) are preserved as-is.
 */
const softWrap = (value: string | null | undefined, width = 80): string | null | undefined => {
  if (value === null || value === undefined) return value
  const normalized = value.replace(/\r\n?/g, '\n')
  const lines: string[] = []
  for (const raw of normalized.split('\n')) {
    const para = raw.replace(/\s+$/g, '')
    if (para.length <= width) {
      lines.push(para)
      continue
    }
    let start = 0
    while (para.length - start > width) {
      let cut = width
      const segment = para.slice(start, start + width)
      const lastSpace = segment.lastIndexOf(' ')
      if (lastSpace > 0) cut = lastSpace
      lines.push(para.slice(start, start + cut))
      start += cut
      while (start < para.length && para[start] === ' ') start++
    }
    lines.push(para.slice(start))
  }
  return lines.join('\n')
}

const softWrapCell = (value: ExportColumnValue): ExportColumnValue => softWrap(typeof value === 'string' ? value : null)

const EXPORT_COLUMN_DEFS: Record<
  string,
  { label: string; get: (student: ExportAnswerStudent, answer: ExportAnswerQuestion) => ExportColumnValue }
> = {
  student_number: { label: 'Student #', get: (s) => s.student_id },
  student_name: { label: 'Student Name', get: (s) => s.full_name },
  student_email: { label: 'Email', get: (s) => s.email },
  section: { label: 'Section', get: (s) => s.section },
  attempt_number: { label: 'Attempt #', get: (s) => s.attempt_number },
  status: { label: 'Status', get: (s) => s.status },
  started_at: { label: 'Started', get: (s) => s.started_at },
  submitted_at: { label: 'Submitted', get: (s) => s.submitted_at },
  time_used_seconds: { label: 'Time used (s)', get: (s) => s.time_used_seconds },
  score: { label: 'Score', get: (s) => s.score },
  score_percent: { label: 'Score %', get: (s) => s.score_percent },
  passed: { label: 'Passed', get: (s) => yesNo(s.passed) },
  risk_score: { label: 'Risk score', get: (s) => s.risk_score },
  risk_level: { label: 'Risk level', get: (s) => s.risk_level },
  risk_violation_questions: { label: 'Violation Questions', get: (s) => s.risk_violation_questions },
  risk_fullscreen_away: { label: 'Fullscreen Away', get: (s) => s.risk_fullscreen_away },
  question_id: { label: 'Question ID', get: (_s, a) => a.question_id },
  question_position: { label: 'Question #', get: (_s, a) => a.question_position },
  question_content: { label: 'Question', get: (_s, a) => softWrapCell(a.question_content) },
  question_type: { label: 'Type', get: (_s, a) => a.question_type },
  question_difficulty: { label: 'Difficulty', get: (_s, a) => a.question_difficulty },
  question_category: { label: 'Category', get: (_s, a) => a.question_category },
  question_points: { label: 'Points', get: (_s, a) => a.question_points },
  question_explanation: { label: 'Explanation', get: (_s, a) => softWrapCell(a.question_explanation) },
  question_model_answer: { label: 'Model answer', get: (_s, a) => softWrapCell(a.question_model_answer) },
  question_min_words: { label: 'Min words', get: (_s, a) => a.question_min_words },
  question_max_words: { label: 'Max words', get: (_s, a) => a.question_max_words },
  essay_keywords: { label: 'Essay keywords', get: (_s, a) => a.essay_keywords?.join('; ') },
  essay_autograde: { label: 'Auto-graded', get: (_s, a) => yesNo(a.essay_autograde) },
  choice_id: { label: 'Choice ID', get: (_s, a) => a.choice_id },
  answer_text: { label: 'Student Answer', get: (_s, a) => softWrapCell(a.answer_text ?? a.choice_content) },
  correct_choice_content: { label: 'Correct Answer', get: (_s, a) => softWrapCell(a.correct_choice_content ?? a.question_model_answer) },
  is_correct: { label: 'Correct?', get: (_s, a) => yesNo(a.is_correct) },
  points_earned: { label: 'Points Earned', get: (_s, a) => a.points_earned },
  points_possible: { label: 'Points Possible', get: (_s, a) => a.points_possible },
  feedback: { label: 'Feedback', get: (_s, a) => softWrapCell(a.feedback) },
  graded_at: { label: 'Graded at', get: (_s, a) => a.graded_at },
  auto_graded: { label: 'Auto-graded', get: (_s, a) => yesNo(a.auto_graded) },
  time_spent_seconds: { label: 'Time spent (s)', get: (_s, a) => a.time_spent_seconds },
}

const EXPORT_DEFAULT_COLUMNS = [
  'student_number',
  'student_name',
  'section',
  'score',
  'score_percent',
  'passed',
  'risk_score',
  'risk_level',
  'question_position',
  'question_content',
  'question_type',
  'question_points',
  'answer_text',
  'correct_choice_content',
  'points_earned',
  'points_possible',
  'is_correct',
]

// ---------------------------------------------------------------------------
// Teacher API
// ---------------------------------------------------------------------------

export const teacherApi = {
  async courses(): Promise<Course[]> {
    const { data, error } = await getSupabase().from('courses').select('*').order('name')
    if (error) throw toError(error, 'Request failed.')
    return (data ?? []) as Course[]
  },

  async createCourse(name: string, code: string): Promise<Course> {
    const teacherId = getStoredUser()?.id
    if (!teacherId) throw new Error('Not authenticated')
    return single(
      getSupabase()
        .from('courses')
        .insert({ name: name.trim(), code: code.trim(), teacher_id: teacherId })
        .select()
        .single(),
    )
  },

  async deleteCourse(id: string) {
    const { error } = await getSupabase().from('courses').delete().eq('id', id)
    if (error) throw toError(error, 'Request failed.')
  },

  async exams(): Promise<Exam[]> {
    const { data, error } = await getSupabase()
      .from('exams')
      .select('id, title, description, course_id, status, start_time, end_time, duration_minutes, passing_score, allow_history, assigned_count:exam_access(count), course:courses(name)')
      .order('created_at', { ascending: false })
    if (error) throw toError(error, 'Request failed.')
    return (data ?? []).map((row) => ({
      ...row,
      course_name: (row.course as unknown as { name?: string } | null | undefined)?.name ?? null,
      assigned_count: Array.isArray(row.assigned_count) ? (row.assigned_count[0]?.count ?? 0) : 0,
    })) as unknown as Exam[]
  },

  async exam(id: string): Promise<Exam> {
    return single(getSupabase().from('exams').select('*').eq('id', id).maybeSingle())
  },

  async createExam(exam: Partial<Exam>): Promise<Exam> {
    const teacherId = getStoredUser()?.id
    if (!teacherId) throw new Error('Not authenticated')
    return single(
      getSupabase()
        .from('exams')
        .insert({ ...exam, teacher_id: teacherId, status: exam.status ?? 'draft' })
        .select()
        .single(),
    )
  },

  async updateExam(id: string, patch: Partial<Exam>) {
    const { error } = await getSupabase().from('exams').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id)
    if (error) throw toError(error, 'Request failed.')
  },

  async deleteExam(id: string) {
    const { error } = await getSupabase().from('exams').delete().eq('id', id)
    if (error) throw toError(error, 'Request failed.')
  },

  async publishExam(id: string, publish: boolean) {
    const { error } = await getSupabase()
      .from('exams')
      .update({ status: publish ? 'published' : 'draft', published_at: publish ? new Date().toISOString() : null })
      .eq('id', id)
    if (error) throw toError(error, 'Request failed.')
  },

  async examDetail(id: string) {
    return rpc('fn_teacher_exam_detail', { p_exam_id: id })
  },

  async banks(): Promise<(QuestionBank & { question_count: number })[]> {
    const { data, error } = await getSupabase()
      .from('question_bank')
      .select('*, question_count:questions(count)')
      .order('created_at', { ascending: false })
    if (error) throw toError(error, 'Request failed.')
    return (data ?? []).map((row) => ({
      ...row,
      question_count: Array.isArray(row.question_count) ? (row.question_count[0]?.count ?? 0) : 0,
    })) as unknown as (QuestionBank & { question_count: number })[]
  },

  async createBank(name: string, description: string | null): Promise<QuestionBank> {
    const teacherId = getStoredUser()?.id
    if (!teacherId) throw new Error('Not authenticated')
    return single(getSupabase().from('question_bank').insert({ name, description, teacher_id: teacherId }).select().single())
  },

  async deleteBank(id: string) {
    const { error } = await getSupabase().from('question_bank').delete().eq('id', id)
    if (error) throw toError(error, 'Request failed.')
  },

  async bankQuestions(bankId: string) {
    return rpc('fn_teacher_bank_questions', { p_bank_id: bankId })
  },

  async bankQuestionCounts(): Promise<Record<string, number>> {
    const { data, error } = await getSupabase()
      .from('questions')
      .select('question_bank_id')
      .not('question_bank_id', 'is', null)
    if (error) throw toError(error, 'Request failed.')
    const counts: Record<string, number> = {}
    for (const row of data ?? []) {
      const key = row.question_bank_id
      counts[key] = (counts[key] ?? 0) + 1
    }
    return counts
  },

  async createQuestion(
    bankId: string | null,
    q: { content: string; difficulty: string; category: string | null; points: number; explanation: string | null; choices: { content: string; is_correct: boolean }[]; question_type?: string; title?: string | null; model_answer?: string | null; rubric?: string | null; min_words?: number; max_words?: number | null; essay_keywords?: string[]; essay_autograde?: boolean; programming_language?: string | null; starter_code?: string | null },
  ) {
    const questionType = q.question_type ?? 'multiple_choice'
    const { data: question, error: qError } = await getSupabase()
      .from('questions')
      .insert({ question_bank_id: bankId, teacher_id: getStoredUser()?.id, title: q.title ?? null, content: q.content, difficulty: q.difficulty, category: q.category, points: q.points, explanation: q.explanation, question_type: questionType, model_answer: q.model_answer ?? null, rubric: q.rubric ?? null, min_words: q.min_words ?? 0, max_words: q.max_words ?? null, essay_keywords: q.essay_keywords ?? [], essay_autograde: q.essay_autograde ?? false, programming_language: q.programming_language ?? null, starter_code: q.starter_code ?? null })
      .select()
      .single()
    if (qError) throw qError
    if (questionType === 'multiple_choice' && q.choices.length > 0) {
      const { error: cError } = await getSupabase().from('choices').insert(
        q.choices.map((c, i) => ({ question_id: question.id, content: c.content, is_correct: c.is_correct, position: i })),
      )
      if (cError) throw cError
    }
    return question
  },

  async updateQuestion(questionId: string, patch: Partial<{ content: string; difficulty: string; category: string | null; points: number; explanation: string | null; question_type: string; title: string | null; model_answer: string | null; rubric: string | null; min_words: number; max_words: number | null; essay_keywords: string[]; essay_autograde: boolean; programming_language: string | null; starter_code: string | null }>) {
    const { error } = await getSupabase().from('questions').update(patch).eq('id', questionId)
    if (error) throw toError(error, 'Request failed.')
  },

  /** Replace the test cases of a programming question (teacher only). */
  async setQuestionTests(questionId: string, tests: QuestionTestCase[]) {
    await rpc('fn_set_question_tests', { p_question_id: questionId, p_tests: tests })
  },

  async replaceChoices(questionId: string, choices: { content: string; is_correct: boolean }[]) {
    const { error: delError } = await getSupabase().from('choices').delete().eq('question_id', questionId)
    if (delError) throw delError
    const { error: insError } = await getSupabase()
      .from('choices')
      .insert(choices.map((c, i) => ({ question_id: questionId, content: c.content, is_correct: c.is_correct, position: i })))
    if (insError) throw insError
  },

  async deleteQuestion(questionId: string) {
    const { error } = await getSupabase().from('questions').delete().eq('id', questionId)
    if (error) throw toError(error, 'Request failed.')
  },

  async examQuestions(examId: string): Promise<{ question_id: string; points: number }[]> {
    const { data, error } = await getSupabase().from('exam_questions').select('question_id, points').eq('exam_id', examId)
    if (error) throw toError(error, 'Request failed.')
    return (data ?? []) as { question_id: string; points: number }[]
  },

  async setExamQuestions(examId: string, questionIds: string[], points: number) {
    const { error: delError } = await getSupabase().from('exam_questions').delete().eq('exam_id', examId)
    if (delError) throw delError
    if (questionIds.length === 0) return
    const { error: insError } = await getSupabase().from('exam_questions').insert(
      questionIds.map((qid, i) => ({ exam_id: examId, question_id: qid, position: i, points })),
    )
    if (insError) throw insError
  },

  // Monitoring
  async examStudentRecords(examId: string): Promise<StudentExam[]> {
    const { data, error } = await getSupabase()
      .from('student_exams')
      .select('*, student:users(id, full_name, student_id)')
      .eq('exam_id', examId)
      .order('last_active_at', { ascending: false })
    if (error) throw toError(error, 'Request failed.')
    return (data ?? []).map((row) => ({ ...row, student: row.student ?? null })) as unknown as StudentExam[]
  },

  async examAssignedStudents(examId: string): Promise<UserProfile[]> {
    const { data, error } = await getSupabase()
      .from('exam_access')
      .select('student_user_id, users(id, full_name, student_id, students(course_id, section, courses(name)))')
      .eq('exam_id', examId)
    if (error) throw toError(error, 'Request failed.')
    const result: UserProfile[] = []
    for (const row of data ?? []) {
      const user = Array.isArray(row.users) ? row.users[0] : (row.users as Record<string, unknown> | null)
      if (!user) continue
      const student = Array.isArray(user.students) ? user.students[0] : (user.students as Record<string, unknown> | null)
      const course = student?.courses
      const courseName = Array.isArray(course) ? course[0]?.name : (course as { name?: string } | null)?.name
      result.push({
        id: user.id as string,
        role: 'student',
        full_name: user.full_name as string,
        email: null,
        student_id: (user.student_id as string | null) ?? null,
        course_id: (student?.course_id as string | null) ?? null,
        course_name: courseName ?? null,
        section: (student?.section as string | null) ?? null,
      })
    }
    return result
  },

  async examRiskScores(examId: string): Promise<RiskScore[]> {
    const { data, error } = await getSupabase().from('risk_scores').select('*').eq('exam_id', examId)
    if (error) throw toError(error, 'Request failed.')
    return (data ?? []) as RiskScore[]
  },

  async recentActivity(examId: string, limit = 60): Promise<ActivityLog[]> {
    const { data, error } = await getSupabase()
      .from('activity_logs')
      .select('*')
      .eq('exam_id', examId)
      .order('created_at', { ascending: false })
      .limit(limit)
    if (error) throw toError(error, 'Request failed.')
    return (data ?? []) as ActivityLog[]
  },

  async questionBatch(questionIds: string[]): Promise<{ id: string; content: string }[]> {
    if (questionIds.length === 0) return []
    const { data, error } = await getSupabase().from('questions').select('id, content').in('id', questionIds)
    if (error) throw toError(error, 'Request failed.')
    return (data ?? []) as { id: string; content: string }[]
  },

  async teacherStudents(): Promise<UserProfile[]> {
    const { data, error } = await getSupabase()
      .from('users')
      .select('id, full_name, student_id, email, students(course_id, section, courses(name))')
      .eq('role_id', '00000000-0000-0000-0000-000000000001')
      .order('full_name')
    if (error) throw toError(error, 'Request failed.')
    return (data ?? []).map((row) => {
      const student = (Array.isArray(row.students) ? row.students[0] : row.students) as { course_id?: string | null; section?: string | null; courses?: { name?: string }[] | { name?: string } | null } | undefined
      const course = student?.courses
      const courseName = Array.isArray(course) ? course[0]?.name : course?.name
      return {
        id: row.id,
        role: 'student',
        full_name: row.full_name,
        email: row.email ?? null,
        student_id: row.student_id ?? null,
        course_id: student?.course_id ?? null,
        course_name: courseName ?? null,
        section: student?.section ?? null,
      }
    }) as UserProfile[]
  },

  async updateStudent(studentUserId: string, patch: { course_id?: string | null; section?: string | null }) {
    return rpc('fn_update_student', {
      p_student_user_id: studentUserId,
      p_course_id: patch.course_id ?? null,
      p_section: patch.section ?? null,
    })
  },

  async deleteStudent(studentUserId: string) {
    return rpc('fn_delete_student', { p_student_user_id: studentUserId })
  },

  async studentExamAccess(studentUserId: string): Promise<string[]> {
    const teacherId = getStoredUser()?.id
    const { data, error } = await getSupabase()
      .from('exam_access')
      .select('exam_id')
      .eq('student_user_id', studentUserId)
    if (error) throw toError(error, 'Request failed.')
    const all = (data ?? []).map((row) => row.exam_id)
    if (!teacherId) return all
    const { data: owned, error: ownErr } = await getSupabase().from('exams').select('id').eq('teacher_id', teacherId)
    if (ownErr) throw ownErr
    const ownedIds = new Set((owned ?? []).map((r) => r.id))
    return all.filter((id) => ownedIds.has(id))
  },

  async setStudentExamAccess(studentUserId: string, examIds: string[]) {
    return rpc('fn_set_student_exam_access', {
      p_student_user_id: studentUserId,
      p_exam_ids: examIds,
    })
  },

  /** Bulk-add exam access for many students (additive, never removes). */
  async grantExamAccess(studentUserIds: string[], examIds: string[]): Promise<{ granted: number }> {
    return rpc('fn_grant_exam_access', {
      p_student_user_ids: studentUserIds,
      p_exam_ids: examIds,
    })
  },

  async examStudentIds(examId: string): Promise<string[]> {
    const { data, error } = await getSupabase().from('exam_access').select('student_user_id').eq('exam_id', examId)
    if (error) throw toError(error, 'Request failed.')
    return (data ?? []).map((row) => row.student_user_id)
  },

  /** Per-exam assigned sections (+ counts) for the teacher's section filter. */
  async examAssignedSections(): Promise<{ exam_id: string; assigned_count: number; sections: string[] }[]> {
    try {
      return await rpc('fn_exam_assigned_sections', {})
    } catch {
      return []
    }
  },

  async setExamStudents(examId: string, studentUserIds: string[]) {
    return rpc('fn_set_exam_access', {
      p_exam_id: examId,
      p_student_user_ids: studentUserIds,
    })
  },

  /** Teacher grants one extra attempt to one student for one exam. */
  async grantRetake(examId: string, studentUserId: string): Promise<{ retakes_allowed: number }> {
    return rpc('fn_grant_retake', {
      p_exam_id: examId,
      p_student_user_id: studentUserId,
    })
  },

  async createStudents(rows: { full_name: string; student_id: string; email?: string | null; password: string; course_id?: string | null; section?: string | null }[]) {
    return rpc<{ student_id: string; full_name: string; ok: boolean; error?: string }[]>('fn_create_students', {
      p_students: rows.map((r) => ({
        full_name: r.full_name,
        student_id: r.student_id,
        email: r.email ?? null,
        password: r.password,
        course_id: r.course_id ?? null,
        section: r.section ?? null,
      })),
    })
  },

  async resultDetail(studentExamId: string) {
    return rpc('fn_result_detail', { p_student_exam_id: studentExamId })
  },

  async gradeEssayAnswer(studentExamId: string, questionId: string, points: number, feedback?: string | null) {
    return rpc('fn_grade_essay_answer', {
      p_student_exam_id: studentExamId,
      p_question_id: questionId,
      p_points: points,
      p_feedback: feedback ?? null,
    })
  },

  /** (Re-)run keyword auto-grading over an attempt's still-ungraded essays. */
  async autogradeAttemptEssays(studentExamId: string): Promise<{ graded: number; pending: number }> {
    return rpc('fn_autograde_student_exam', { p_student_exam_id: studentExamId })
  },

  async pendingEssayCounts(examId: string): Promise<{ student_exam_id: string; pending_count: number }[]> {
    return rpc('fn_pending_essay_count', { p_exam_id: examId })
  },

  async exportResults(examId: string) {
    return rpc('fn_export_results', { p_exam_id: examId })
  },

  async importAnswerGrades(
    examId: string,
    rows: { student_number: string; question_position: number; points_earned: number; feedback: string | null }[],
  ): Promise<{ applied: number; skipped: number; errors: { student_number: string; question_position: string; reason: string }[]; attempts_affected: number }> {
    return rpc('fn_import_answer_grades', {
      p_exam_id: examId,
      p_rows: rows,
    })
  },

  async recomputeExamPassFail(examId: string): Promise<{ recomputed: number }> {
    return rpc('fn_recompute_exam_passfail', { p_exam_id: examId })
  },

  async exportExamAnswers(
    examId: string,
    options: {
      studentUserIds: string[];
      columns: string[];
      format: 'csv' | 'txt';
      /** Client-side filter so teachers can isolate Essay / MCQ / Both without a new RPC. */
      questionType?: 'all' | 'essay' | 'multiple_choice';
    },
  ) {
    const data = await rpc<ExportAnswerPayload>('fn_export_exam_answers', {
      p_exam_id: examId,
      p_student_user_ids: options.studentUserIds.length > 0 ? options.studentUserIds : null,
      p_columns: options.columns.length > 0 ? options.columns : null,
    })

    if (!data || !data.exam || data.students.length === 0) {
      throw new Error('No matching students with submitted attempts were found for this exam.')
    }

    const filter = options.questionType ?? 'all'
    const matchesFilter = (answer: ExportAnswerQuestion) => {
      if (filter === 'all') return true
      return (answer.question_type ?? 'multiple_choice') === filter
    }

    const columns = (options.columns.length > 0 ? options.columns : EXPORT_DEFAULT_COLUMNS).filter(
      (key) => EXPORT_COLUMN_DEFS[key] !== undefined,
    )

    const rows: (string | number | boolean | null | undefined)[][] = [
      columns.map((key) => EXPORT_COLUMN_DEFS[key].label),
    ]

    for (const student of data.students) {
      for (const answer of student.answers) {
        if (!matchesFilter(answer)) continue
        rows.push(
          columns.map((key) => EXPORT_COLUMN_DEFS[key].get(student, answer)),
        )
      }
    }

    if (rows.length === 1) {
      const label = filter === 'essay' ? 'essay' : filter === 'multiple_choice' ? 'MCQ' : 'matching'
      throw new Error(`No ${label} answers found for the selected students.`)
    }

    const base = data.exam.title.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'exam'
    if (options.format === 'csv') {
      downloadCSV(`${base}-answers.csv`, rows)
    } else {
      const txt = rows.map((row) => row.map((v) => v ?? '').join('\t')).join('\n')
      downloadText(`${base}-answers.txt`, txt)
    }
  },
}

export { rpc }
