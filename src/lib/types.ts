export type Role = 'student' | 'teacher'

export type Difficulty = 'easy' | 'medium' | 'hard'

export type QuestionType = 'multiple_choice' | 'essay' | 'programming'

/** One stdin / expected-output pair of a programming question. */
export interface QuestionTestCase {
  stdin: string
  expected_output: string
  is_sample: boolean
}

export type GradingStatus = 'complete' | 'pending'

export type ExamStatus = 'draft' | 'published' | 'archived'

export type StudentExamStatus = 'not_started' | 'in_progress' | 'submitted' | 'time_up'

export type RiskLevel = 'low' | 'medium' | 'high'

export interface UserProfile {
  id: string
  role: Role
  full_name: string
  email?: string | null
  student_id?: string | null
  course_id?: string | null
  course_name?: string | null
  section?: string | null
}

export interface Course {
  id: string
  name: string
  code: string
  teacher_id: string
}

export interface QuestionBank {
  id: string
  teacher_id: string
  name: string
  description: string | null
  created_at: string
  question_count?: number
}

export interface Choice {
  id: string
  question_id: string
  content: string
  is_correct: boolean
  position: number
}

/** Choice as exposed to students (no is_correct). */
export interface PublicChoice {
  id: string
  question_id: string
  content: string
  position: number
}

export interface Question {
  id: string
  question_bank_id: string | null
  teacher_id: string
  content: string
  difficulty: Difficulty
  category: string | null
  points: number
  explanation: string | null
  created_at: string
  question_type: QuestionType
  title?: string | null
  model_answer: string | null
  rubric: string | null
  min_words: number
  max_words: number | null
  essay_keywords: string[]
  essay_autograde: boolean
  programming_language?: string | null
  starter_code?: string | null
  test_cases?: QuestionTestCase[]
  choices?: Choice[]
}

export interface Exam {
  id: string
  teacher_id: string
  course_id: string | null
  title: string
  description: string | null
  instructions: string | null
  start_time: string | null
  end_time: string | null
  duration_minutes: number
  passing_score: number
  randomize_questions: boolean
  randomize_choices: boolean
  show_score_after: boolean
  allow_review: boolean
  allow_history: boolean
  auto_submit: boolean
  status: ExamStatus
  published_at: string | null
  created_at: string
  updated_at: string
  course_name?: string | null
  question_count?: number
  assigned_count?: number
  total_points?: number
  /** Student-scoped: extra attempts granted beyond the first (from exam_access). */
  retakes_allowed?: number
}

export interface ExamQuestion {
  id: string
  exam_id: string
  question_id: string
  position: number
  points: number
}

export interface StudentExam {
  id: string
  exam_id: string
  student_user_id: string
  attempt_number?: number
  status: StudentExamStatus
  started_at: string | null
  submitted_at: string | null
  time_used_seconds: number
  score: number | null
  score_percent: number | null
  passed: boolean | null
  current_question_index: number
  question_order: string[] | null
  answers: Record<string, string | null> | null
  risk_score: number
  is_online: boolean
  last_active_at: string | null
  grading_status?: GradingStatus
  exam?: Exam
  student?: { id: string; full_name: string; student_id: string } | null
}

export interface StudentAnswer {
  id: string
  student_exam_id: string
  question_id: string
  choice_id: string | null
  answer_text: string | null
  feedback: string | null
  graded_by: string | null
  graded_at: string | null
  auto_graded: boolean
  is_correct: boolean | null
  points_earned: number | null
  time_spent_seconds: number
  updated_at: string
  question?: Question
  choice?: Choice | null
}

export type ActivityEventType =
  | 'tab_switch'
  | 'window_blur'
  | 'fullscreen_exit'
  | 'copy_attempt'
  | 'paste_attempt'
  | 'cut_attempt'
  | 'right_click'
  | 'selection_attempt'
  | 'devtools'
  | 'refresh_attempt'
  | 'navigate_attempt'
  | 'find_attempt'
  | 'print_attempt'
  | 'save_attempt'
  | 'zoom_attempt'
  | 'new_tab'
  | 'idle'
  | 'started'
  | 'submitted'
  | 'time_up'
  | 'warning'

export interface ActivityLog {
  id: number
  student_exam_id: string
  student_user_id: string
  exam_id: string
  event_type: ActivityEventType
  risk_points: number
  meta: Record<string, unknown> | null
  created_at: string
}

export interface RiskScore {
  id: string
  student_exam_id: string
  student_user_id: string
  exam_id: string
  total_points: number
  level: RiskLevel
  tab_switches: number
  fullscreen_exits: number
  copy_attempts: number
  paste_attempts: number
  cut_attempts: number
  devtools_attempts: number
  refresh_attempts: number
  navigate_attempts: number
  find_attempts: number
  print_attempts: number
  save_attempts: number
  zoom_attempts: number
  new_tab_attempts: number
  idle_events: number
  idle_seconds: number
  updated_at: string
}

/** Payload returned by the auth edge function. */
export interface AuthResponse {
  token: string
  user: UserProfile
}

/** A programming test case as the student sees it.
 * The expected output of a hidden test is never sent to the browser.
 */
export interface ProgrammingTestCase {
  stdin: string
  expected_output: string | null
  is_sample: boolean
}

export interface ExamQuestionPublic {
  exam_id: string
  question_id: string
  position: number
  points: number
  content: string
  difficulty: Difficulty
  category: string | null
  explanation: string | null
  question_type: QuestionType
  title?: string | null
  rubric: string | null
  min_words: number
  max_words: number | null
  programming_language?: string | null
  starter_code?: string | null
  sample_tests?: { stdin: string; expected_output: string }[]
  /** Every test case; hidden ones carry no expected output. */
  test_cases?: ProgrammingTestCase[]
  choices: PublicChoice[]
}

/** Result of running a programming answer on the cloud runner. */
export interface CodeRunTestResult {
  hidden: boolean
  verdict: string
  /** Runner status line, when it sends one. */
  status?: string | null
  /** Execution duration reported by the runner, when available. */
  time?: string | null
  output: string | null
  error: string | null
  expected_output: string | null
  stdin: string | null
}

export interface CodeRunResult {
  mode: 'run' | 'sample' | 'grade'
  language: string
  verdict: string
  passed: number
  total: number
  earned: number
  points: number
  tests: CodeRunTestResult[]
}

/** Essay word-count helper shared by student + teacher UIs. */
export function countWords(text: string | null | undefined): number {
  if (!text) return 0
  return text.trim().split(/\s+/).filter(Boolean).length
}

/** Whether a student may see this attempt in history / open its review. */
export function isHistoryVisible(attempt: { exam?: { allow_history?: boolean | null } | null }): boolean {
  return attempt.exam?.allow_history !== false
}
