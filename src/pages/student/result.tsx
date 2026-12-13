import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  BarChart3,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock3,
  Code2,
  ListChecks,
  PenLine,
  RefreshCw,
  Search,
  ShieldCheck,
  TimerOff,
  Trophy,
  XCircle,
  type LucideIcon,
} from 'lucide-react'
import { studentApi } from '@/api/supabase-api'
import { getSupabase } from '@/lib/supabase'
import { useAttemptRealtime } from '@/hooks/use-realtime'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PageLoader } from '@/components/common/page-loader'
import { EVENT_LABELS, computeRisk, riskCountItems, riskIncidentTotal } from '@/lib/risk'
import { formatClock, formatDateTime } from '@/lib/utils'
import type { ActivityEventType, ActivityLog, RiskScore } from '@/lib/types'

type QuestionType = 'multiple_choice' | 'essay' | 'programming' | 'identification' | 'true_false'

interface ResultAnswer {
  question_id: string
  title?: string | null
  content: string
  difficulty: string
  category: string | null
  points: number
  explanation: string | null
  question_type?: QuestionType
  rubric?: string | null
  choice_id: string | null
  answer_text: string | null
  feedback: string | null
  graded_at: string | null
  auto_graded?: boolean
  is_correct: boolean | null
  points_earned: number | null
  time_spent_seconds: number
  choices: { id: string; content: string; is_correct: boolean | null; position: number }[]
}

interface ResultPayload {
  student_exam: {
    id: string
    status: string
    attempt_number?: number
    grading_status?: 'complete' | 'pending'
    score: number | null
    score_percent: number | null
    passed: boolean | null
    time_used_seconds: number
    risk_score: number
    submitted_at: string | null
  }
  exam: {
    id: string
    title: string
    course_name?: string | null
    duration_minutes?: number
    show_score_after: boolean
    allow_review: boolean
    passing_score: number
    total_points?: number
  }
  answers: ResultAnswer[]
  risk: RiskScore | null
}

type AnswerStatus = 'correct' | 'incorrect' | 'pending' | 'partial'
type ReviewFilter = 'all' | 'correct' | 'incorrect' | 'pending'

const TYPE_LABEL: Record<string, string> = {
  multiple_choice: 'Multiple choice',
  essay: 'Essay',
  programming: 'Programming',
  identification: 'Identification',
  true_false: 'True or False',
}

const TYPE_ICON: Record<string, { icon: LucideIcon; className: string }> = {
  programming: {
    icon: Code2,
    className: 'bg-blue-100 text-blue-600 dark:bg-blue-500/15 dark:text-blue-300',
  },
  essay: {
    icon: PenLine,
    className: 'bg-emerald-100 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-300',
  },
  identification: {
    icon: ListChecks,
    className: 'bg-violet-100 text-violet-600 dark:bg-violet-500/15 dark:text-violet-300',
  },
  true_false: {
    icon: CheckCircle2,
    className: 'bg-violet-100 text-violet-600 dark:bg-violet-500/15 dark:text-violet-300',
  },
  multiple_choice: {
    icon: ListChecks,
    className: 'bg-violet-100 text-violet-600 dark:bg-violet-500/15 dark:text-violet-300',
  },
}

const STATUS_META: Record<
  AnswerStatus,
  { label: string; icon: LucideIcon; badgeClass: string }
> = {
  correct: {
    label: 'Correct',
    icon: CheckCircle2,
    badgeClass: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  },
  incorrect: {
    label: 'Incorrect',
    icon: XCircle,
    badgeClass: 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300',
  },
  pending: {
    label: 'Pending',
    icon: Clock3,
    badgeClass: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
  },
  partial: {
    label: 'Partly correct',
    icon: CheckCircle2,
    badgeClass: 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300',
  },
}

const FILTERS: {
  key: ReviewFilter
  label: string
  icon?: LucideIcon
  idle: string
  active: string
}[] = [
  {
    key: 'all',
    label: 'All Questions',
    idle: 'border-transparent bg-muted text-foreground hover:bg-muted/70',
    active: 'border-blue-600 bg-blue-600 text-white shadow-sm',
  },
  {
    key: 'correct',
    label: 'Correct',
    icon: CheckCircle2,
    idle: 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300',
    active: 'border-emerald-600 bg-emerald-600 text-white shadow-sm',
  },
  {
    key: 'incorrect',
    label: 'Incorrect',
    icon: XCircle,
    idle: 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300',
    active: 'border-rose-600 bg-rose-600 text-white shadow-sm',
  },
  {
    key: 'pending',
    label: 'Pending',
    icon: Clock3,
    idle: 'border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300',
    active: 'border-amber-500 bg-amber-500 text-white shadow-sm',
  },
]

// Copy, paste and cut are allowed actions now, so they are not listed here.
const HIDDEN_CLIPBOARD_EVENTS: ActivityEventType[] = ['copy_attempt', 'paste_attempt', 'cut_attempt']

/** Event names for one question, short enough for the card header. */
function riskLabelList(events: ActivityEventType[]): string {
  const names = Array.from(new Set(events)).map((type) => EVENT_LABELS[type])
  if (names.length <= 2) return names.join(', ')
  return `${names.slice(0, 2).join(', ')} +${names.length - 2} more`
}

function isOpenType(type?: string) {
  return type === 'essay' || type === 'programming'
}

function answerStatus(answer: ResultAnswer): AnswerStatus {
  if (isOpenType(answer.question_type)) {
    if (answer.points_earned === null) return 'pending'
    if (answer.points_earned >= answer.points) return 'correct'
    if (answer.points_earned > 0) return 'partial'
    return 'incorrect'
  }
  if (answer.is_correct === true) return 'correct'
  if (answer.is_correct === false) return 'incorrect'
  // Auto-checked questions with no verdict yet are still waiting on the instructor.
  if (answer.points_earned === null) return 'pending'
  return answer.points_earned >= answer.points ? 'correct' : 'incorrect'
}

/** Label shown on the row badge. Graded written answers read "Graded" with the score beside it. */
function rowBadge(answer: ResultAnswer, status: AnswerStatus) {
  if (isOpenType(answer.question_type) && (status === 'correct' || status === 'partial')) {
    return {
      label: 'Graded',
      icon: CheckCircle2,
      badgeClass: STATUS_META.correct.badgeClass,
    }
  }
  return STATUS_META[status]
}

export function StudentResultPage() {
  const { studentExamId } = useParams<{ studentExamId: string }>()
  const navigate = useNavigate()
  const [expanded, setExpanded] = useState<string | null>(null)
  const [filter, setFilter] = useState<ReviewFilter>('all')
  const [search, setSearch] = useState('')
  const [integrityOpen, setIntegrityOpen] = useState(false)
  // Which integrity tile is open, so its question numbers show.
  const [openRisk, setOpenRisk] = useState<string | null>(null)

  const resultQuery = useQuery({
    queryKey: ['student-result', studentExamId],
    queryFn: () => studentApi.getResult(studentExamId!) as Promise<ResultPayload>,
    enabled: !!studentExamId,
    retry: 1,
  })

  // Every recorded event, grouped by the question the student was on.
  const activityQuery = useQuery({
    queryKey: ['student-result-activity', studentExamId],
    queryFn: async () => {
      const { data, error } = await getSupabase()
        .from('activity_logs')
        .select('event_type, risk_points, meta')
        .eq('student_exam_id', studentExamId!)
      if (error) throw error
      return (data ?? []) as ActivityLog[]
    },
    enabled: !!studentExamId,
  })

  const questionRisks = useMemo(() => {
    const byQuestion = new Map<number, ActivityEventType[]>()
    for (const log of activityQuery.data ?? []) {
      const index = log.meta?.question_index
      if (typeof index !== 'number') continue
      if (HIDDEN_CLIPBOARD_EVENTS.includes(log.event_type)) continue
      const list = byQuestion.get(index) ?? []
      list.push(log.event_type)
      byQuestion.set(index, list)
    }
    return byQuestion
  }, [activityQuery.data])

  // Question number (shown from 1) and count for every event type.
  const questionsByType = useMemo(() => {
    const byType = new Map<ActivityEventType, Map<number, number>>()
    for (const log of activityQuery.data ?? []) {
      if (HIDDEN_CLIPBOARD_EVENTS.includes(log.event_type)) continue
      const index = log.meta?.question_index
      if (typeof index !== 'number') continue
      const perQuestion = byType.get(log.event_type) ?? new Map<number, number>()
      perQuestion.set(index + 1, (perQuestion.get(index + 1) ?? 0) + 1)
      byType.set(log.event_type, perQuestion)
    }
    return byType
  }, [activityQuery.data])

  // Live grade updates (teacher grading lands without refresh).
  useAttemptRealtime(studentExamId ?? null)

  const answers = resultQuery.data?.answers
  const counts = useMemo(() => {
    const empty: Record<ReviewFilter, number> = { all: 0, correct: 0, incorrect: 0, pending: 0 }
    if (!answers) return empty
    return answers.reduce(
      (acc, answer) => {
        const status = answerStatus(answer)
        acc.all += 1
        if (status === 'correct') acc.correct += 1
        if (status === 'incorrect') acc.incorrect += 1
        if (status === 'pending') acc.pending += 1
        return acc
      },
      { ...empty },
    )
  }, [answers])

  if (resultQuery.isLoading) return <PageLoader />
  if (resultQuery.isError || !resultQuery.data) {
    const hidden =
      resultQuery.error instanceof Error && /HISTORY_HIDDEN|hidden/i.test(resultQuery.error.message)
    return (
      <div className="mx-auto max-w-xl py-16">
        <div className="rounded-2xl border bg-card p-8 text-center shadow-sm">
          <h1 className="text-xl font-semibold">{hidden ? 'History hidden' : 'Result not available'}</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {hidden
              ? 'Your instructor has hidden the history for this exam, so it cannot be reviewed right now.'
              : 'This result could not be loaded. It may not exist or is no longer available.'}
          </p>
          <div className="mt-6 flex justify-center gap-3">
            <Button variant="outline" onClick={() => navigate('/student/history')}>
              View history
            </Button>
            <Button onClick={() => navigate('/student')}>Back to dashboard</Button>
          </div>
        </div>
      </div>
    )
  }

  const { exam, student_exam, risk } = resultQuery.data
  const allAnswers = resultQuery.data.answers
  const breakdown = computeRisk(activityQuery.data ?? [])
  const riskLevel = risk?.level ?? breakdown.level
  const riskPoints = risk?.total_points ?? student_exam.risk_score ?? breakdown.total
  const riskLevelText = String(riskLevel ?? '').replace(/_/g, ' ')
  const riskTone = /high|critical/i.test(riskLevelText)
    ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300'
    : /med|moderate/i.test(riskLevelText)
      ? 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
      : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
  const riskItems = riskCountItems(breakdown, risk, HIDDEN_CLIPBOARD_EVENTS)
  const riskIncidents = riskIncidentTotal(breakdown, risk, HIDDEN_CLIPBOARD_EVENTS)
  const openRiskItem = riskItems.find((item) => item.key === openRisk)
  const openRiskQuestions = openRiskItem
    ? Array.from(
        questionsByType.get(
          (openRiskItem.key === 'idle_time' ? 'idle' : openRiskItem.key) as ActivityEventType,
        ) ?? [],
      ).sort(([a], [b]) => a - b)
    : []
  const showScore = exam.show_score_after
  const revealAnswers = exam.allow_review

  const pendingAnswers = allAnswers.filter((a) => isOpenType(a.question_type) && a.points_earned === null)
  const autoGradedEssays = allAnswers.filter(
    (a) => isOpenType(a.question_type) && a.auto_graded && a.points_earned !== null,
  )
  const totalQuestions = allAnswers.length
  const gradedCount = totalQuestions - pendingAnswers.length
  const gradingProgress = totalQuestions === 0 ? 100 : Math.round((gradedCount / totalQuestions) * 100)

  // The server sets grading_status when it grades an answer, so trust it;
  // a partial score (e.g. 7/10) is a finished grade, not a pending one.
  const gradingIncomplete = student_exam.grading_status
    ? student_exam.grading_status === 'pending'
    : pendingAnswers.length > 0
  const provisional = gradingIncomplete || autoGradedEssays.length > 0
  const percent = student_exam.score_percent
  const scoreIsEmpty = percent === null || percent === undefined || percent === 0
  const scoreLabel = !showScore ? 'Score hidden' : provisional ? 'Provisional Score' : 'Final Score'
  const scoreValue = !showScore
    ? '—'
    : provisional && scoreIsEmpty
      ? 'Pending'
      : `${percent ?? 0}%`

  const timeUp = student_exam.status === 'time_up'
  const submissionLabel = timeUp
    ? 'Time up'
    : student_exam.status === 'submitted'
      ? 'Submitted'
      : student_exam.status.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase())
  const gradingLabel = gradingIncomplete
    ? 'Partially Graded'
    : autoGradedEssays.length > 0
      ? 'Auto-graded · Review pending'
      : 'Fully Graded'
  const gradingBadgeClass = gradingIncomplete
    ? 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
    : autoGradedEssays.length > 0
      ? 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300'
      : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'

  const resultLabel = !showScore ? '—' : provisional ? 'Pending' : student_exam.passed ? 'Passed' : 'Failed'
  const resultTone = !showScore
    ? 'text-muted-foreground'
    : provisional
      ? 'text-orange-500'
      : student_exam.passed
        ? 'text-emerald-600 dark:text-emerald-400'
        : 'text-rose-600 dark:text-rose-400'

  const query = search.trim().toLowerCase()
  const visibleAnswers = allAnswers.filter((answer, idx) => {
    const status = answerStatus(answer)
    const matchesFilter = filter === 'all' || filter === status
    if (!matchesFilter) return false
    if (!query) return true
    if (/^\d+$/.test(query)) return String(idx + 1) === query
    return (
      answer.content.toLowerCase().includes(query) ||
      (answer.title ?? '').toLowerCase().includes(query)
    )
  })

  const integritySummary =
    riskIncidents === 0
      ? 'No monitoring events were recorded for this attempt.'
      : `Your exam session recorded ${riskIncidents} monitoring event${riskIncidents === 1 ? '' : 's'}. View the details below.`

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-5 px-3 pb-10 sm:px-4 lg:space-y-6 lg:px-6">
      {/* Header */}
      <section className="relative overflow-hidden rounded-2xl border border-l-4 border-l-blue-600 bg-gradient-to-r from-blue-50 via-sky-50 to-indigo-50 p-4 shadow-sm sm:p-6 lg:p-8 dark:from-blue-500/10 dark:via-sky-500/5 dark:to-indigo-500/10">
        <div className="relative z-10 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <span className="inline-flex items-center rounded-lg bg-blue-100 px-3 py-1 text-sm font-medium text-blue-700 dark:bg-blue-500/20 dark:text-blue-300">
              {exam.course_name || 'Exam'}
            </span>
            <h1 className="mt-3 text-2xl font-bold tracking-tight sm:text-3xl lg:text-4xl">{exam.title}</h1>
            <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
              <CalendarDays className="h-4 w-4" />
              Submitted {student_exam.submitted_at ? formatDateTime(student_exam.submitted_at) : '—'}
              {student_exam.attempt_number && student_exam.attempt_number > 1 ? (
                <span className="ml-2 rounded-full bg-background/70 px-2 py-0.5 text-xs font-medium">
                  Attempt {student_exam.attempt_number}
                </span>
              ) : null}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:justify-end">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-medium ${
                timeUp
                  ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300'
                  : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
              }`}
            >
              {timeUp ? <TimerOff className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
              {submissionLabel}
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-medium ${gradingBadgeClass}`}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {gradingLabel}
            </span>
          </div>
        </div>

        {/* Decorative laptop */}
        <div
          aria-hidden
          className="pointer-events-none absolute -bottom-1 right-6 hidden origin-bottom-right items-end gap-2 md:flex lg:right-12 lg:scale-125 2xl:right-20 2xl:scale-150"
        >
          <div className="relative h-14 w-24 rounded-md border-[3px] border-blue-500/80 bg-white/70 shadow-md dark:bg-slate-900/60">
            <Code2 className="absolute inset-0 m-auto h-7 w-7 text-blue-500" />
            <div className="absolute -bottom-2 left-1/2 h-2 w-32 -translate-x-1/2 rounded-b-md bg-blue-500/80" />
          </div>
        </div>
      </section>

      {/* Score overview */}
      <section className="rounded-2xl border bg-card p-4 shadow-sm sm:p-5 lg:p-6">
        <SectionTitle icon={BarChart3} iconClass="text-blue-600">
          Score Overview
        </SectionTitle>

        <div className="mt-4 grid gap-4 md:grid-cols-3 lg:gap-5">
          <div className="rounded-xl border border-blue-100 bg-blue-50 p-4 dark:border-blue-500/20 dark:bg-blue-500/10">
            <div className="flex items-start gap-3">
              <Trophy className="mt-0.5 h-7 w-7 text-blue-600 dark:text-blue-300" />
              <div className="min-w-0">
                <p className="font-semibold">{scoreLabel}</p>
                <p className="mt-1 text-3xl font-bold tracking-tight lg:text-4xl text-slate-900 dark:text-slate-50">
                  {scoreValue}
                </p>
              </div>
            </div>
            <p className="mt-3 text-sm text-muted-foreground">
              {!showScore
                ? 'Your instructor has hidden scores for this exam.'
                : provisional
                  ? 'This score may change after grading.'
                  : `${student_exam.score ?? 0} of ${exam.total_points ?? '—'} points`}
            </p>
          </div>

          <div className="rounded-xl border border-orange-100 bg-orange-50 p-4 dark:border-orange-500/20 dark:bg-orange-500/10">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-7 w-7 text-orange-400" />
              <div className="min-w-0">
                <p className="font-semibold">Final Result</p>
                <p className={`mt-1 text-3xl font-bold tracking-tight lg:text-4xl ${resultTone}`}>{resultLabel}</p>
              </div>
            </div>
            <p className="mt-3 text-sm text-muted-foreground">
              {!showScore
                ? 'Not shown by your instructor.'
                : provisional
                  ? 'Final result comes after grading.'
                  : `Passing score: ${exam.passing_score}%`}
            </p>
          </div>

          <div className="rounded-xl border border-violet-100 bg-violet-50 p-4 dark:border-violet-500/20 dark:bg-violet-500/10">
            <div className="flex items-start gap-3">
              <Clock3 className="mt-0.5 h-7 w-7 text-violet-600 dark:text-violet-300" />
              <div className="min-w-0">
                <p className="font-semibold">Time Used</p>
                <p className="mt-1 text-3xl font-bold tracking-tight lg:text-4xl text-slate-900 dark:text-slate-50">
                  {formatClock(student_exam.time_used_seconds)}
                </p>
              </div>
            </div>
            <p className="mt-3 text-sm text-muted-foreground">
              {exam.duration_minutes ? `of ${exam.duration_minutes} minutes allowed` : 'of the allotted time'}
            </p>
          </div>
        </div>

        {/* Grading progress */}
        <div className="mt-4 flex gap-4 rounded-xl border border-emerald-100 bg-emerald-50 p-4 dark:border-emerald-500/20 dark:bg-emerald-500/10">
          <div className="hidden h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white shadow-sm sm:flex dark:bg-emerald-500/10">
            <RefreshCw className="h-6 w-6 text-emerald-600" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-semibold text-emerald-700 dark:text-emerald-300">Grading Progress</p>
                <p className="mt-0.5 text-sm font-medium">
                  {gradingIncomplete
                    ? `${gradedCount} of ${totalQuestions} questions graded`
                    : 'All questions are graded'}
                </p>
              </div>
              {gradingIncomplete ? (
                <span className="inline-flex shrink-0 items-center gap-1.5 text-sm font-medium">
                  <Clock3 className="h-4 w-4" />
                  {pendingAnswers.length} pending
                </span>
              ) : null}
            </div>
            <div
              className="mt-3 h-2 overflow-hidden rounded-full bg-white/80 dark:bg-white/10"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={gradingProgress}
            >
              <div
                className="h-full rounded-full bg-emerald-600 transition-all"
                style={{ width: `${gradingProgress}%` }}
              />
            </div>
            <p className="mt-3 text-sm text-muted-foreground">
              {gradingIncomplete
                ? 'Your instructor is still reviewing your responses.'
                : autoGradedEssays.length > 0
                  ? 'Written answers were graded automatically. Your instructor may review them and change your score.'
                  : 'Grading is complete. These scores are final.'}
            </p>
          </div>
        </div>
      </section>

      {/* Exam integrity — separate from the academic result */}
      <section className="overflow-hidden rounded-2xl border border-indigo-200 bg-indigo-50/70 shadow-sm dark:border-indigo-500/30 dark:bg-indigo-500/10">
        <button
          type="button"
          onClick={() => setIntegrityOpen((open) => !open)}
          aria-expanded={integrityOpen}
          className="flex w-full items-center gap-4 p-5 text-left"
        >
          <ShieldCheck className="h-10 w-10 shrink-0 text-indigo-600 dark:text-indigo-300" />
          <div className="min-w-0 flex-1">
            <p className="text-lg font-semibold">Exam Integrity</p>
            <p className="text-sm text-muted-foreground">{integritySummary}</p>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <div className="text-right">
              <p className="text-xs text-muted-foreground">Risk score</p>
              <p className="text-2xl font-bold leading-none">{riskPoints}</p>
            </div>
            {riskLevelText ? (
              <span
                className={`hidden rounded-full px-2.5 py-1 text-xs font-semibold capitalize sm:inline-flex ${riskTone}`}
              >
                {riskLevelText}
              </span>
            ) : null}
          </div>
          {integrityOpen ? (
            <ChevronUp className="h-5 w-5 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronDown className="h-5 w-5 shrink-0 text-muted-foreground" />
          )}
        </button>

        {integrityOpen ? (
          <div className="space-y-4 border-t border-indigo-200/70 bg-card/60 p-5 dark:border-indigo-500/20">
            <p className="text-sm text-muted-foreground">
              Monitoring information about this attempt. Your instructor sees these events and may use them
              when deciding your final score.
            </p>

            {riskItems.length === 0 ? (
              <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
                No monitoring events were recorded for this attempt.
              </p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                {riskItems.map((item) => {
                  const active = openRisk === item.key
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setOpenRisk(active ? null : item.key)}
                      aria-expanded={active}
                      className={`flex items-center justify-between gap-2 rounded-lg border bg-card p-3 text-left transition ${
                        active
                          ? 'border-indigo-400 bg-indigo-50 dark:bg-indigo-500/10'
                          : 'hover:border-indigo-300 hover:bg-indigo-50/50'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate text-sm">{item.label}</span>
                        <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-xs font-semibold text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300">
                          {item.value}
                        </span>
                      </div>
                      {active ? (
                        <ChevronUp className="h-4 w-4 shrink-0 text-muted-foreground" />
                      ) : (
                        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
                      )}
                    </button>
                  )
                })}
              </div>
            )}

            {openRiskItem ? (
              <div className="rounded-lg border bg-card p-4">
                <p className="text-sm font-semibold">{openRiskItem.label}</p>
                {openRiskQuestions.length === 0 ? (
                  <p className="mt-1 text-sm text-muted-foreground">
                    The question numbers for these events were not recorded in this attempt.
                  </p>
                ) : (
                  <>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Happened on {openRiskQuestions.length === 1 ? 'this question' : 'these questions'}:
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {openRiskQuestions.map(([number, count]) => (
                        <span
                          key={number}
                          className="rounded-full border bg-muted/40 px-3 py-1 text-xs font-medium"
                        >
                          Question {number}
                          {count > 1 ? ` · ${count} times` : ''}
                        </span>
                      ))}
                    </div>
                  </>
                )}
              </div>
            ) : null}

            {riskIncidents > 0 ? (
              <p className="text-xs text-muted-foreground">
                Your instructor may lower your score because of these events.
              </p>
            ) : null}
          </div>
        ) : null}
      </section>

      {/* Answer review */}
      {showScore && revealAnswers && allAnswers.length > 0 ? (
        <section className="rounded-2xl border bg-card p-4 shadow-sm sm:p-5 lg:p-6">
          <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
            <div className="flex items-start gap-3">
              <BookOpen className="mt-1 h-7 w-7 text-emerald-600" />
              <div>
                <h2 className="text-xl font-semibold">Answer Review</h2>
                <p className="text-sm text-muted-foreground">
                  Review your submitted answers and instructor feedback.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {FILTERS.map((item) => {
                const active = filter === item.key
                const Icon = item.icon
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setFilter(item.key)}
                    aria-pressed={active}
                    className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition ${
                      active ? item.active : item.idle
                    }`}
                  >
                    {Icon ? <Icon className="h-4 w-4" /> : null}
                    {item.label}
                    <span className={item.key === 'all' && !active ? 'text-muted-foreground' : ''}>
                      ({counts[item.key]})
                    </span>
                  </button>
                )
              })}
              <div className="relative w-full sm:w-auto">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search..."
                  className="h-9 w-full rounded-full pl-9 sm:w-56 xl:w-72"
                  aria-label="Search questions"
                />
              </div>
            </div>
          </div>

          {visibleAnswers.length === 0 ? (
            <div className="mt-5 rounded-xl border border-dashed p-8 text-center">
              <p className="font-medium">No questions match this filter</p>
              <p className="mt-1 text-sm text-muted-foreground">Try another filter or search term.</p>
            </div>
          ) : (
            <div className="mt-5 space-y-3">
              {visibleAnswers.map((answer) => {
                const index = allAnswers.indexOf(answer)
                return (
                  <AnswerCard
                    key={answer.question_id}
                    answer={answer}
                    index={index}
                    risks={questionRisks.get(index)}
                    isOpen={expanded === answer.question_id}
                    onToggle={() => setExpanded(expanded === answer.question_id ? null : answer.question_id)}
                  />
                )
              })}
            </div>
          )}
        </section>
      ) : null}

      {showScore && !revealAnswers && allAnswers.length > 0 ? (
        <div className="rounded-2xl border border-dashed bg-card p-6 text-center text-sm text-muted-foreground">
          Your instructor has not shared the answers for this exam, so the review is not available.
        </div>
      ) : null}

      <div className="flex justify-center gap-3 pt-2">
        <Button asChild variant="outline">
          <Link to="/student/history">History</Link>
        </Button>
        <Button asChild>
          <Link to="/student">Back to dashboard</Link>
        </Button>
      </div>
    </div>
  )
}

function SectionTitle({
  icon: Icon,
  iconClass,
  children,
}: {
  icon: LucideIcon
  iconClass?: string
  children: React.ReactNode
}) {
  return (
    <h2 className="flex items-center gap-2.5 text-lg font-semibold">
      <Icon className={`h-5 w-5 ${iconClass ?? ''}`} />
      {children}
    </h2>
  )
}

function AnswerCard({
  answer,
  index,
  risks,
  isOpen,
  onToggle,
}: {
  answer: ResultAnswer
  index: number
  risks?: ActivityEventType[]
  isOpen: boolean
  onToggle: () => void
}) {
  const status = answerStatus(answer)
  const meta = STATUS_META[status]
  const badge = rowBadge(answer, status)
  const BadgeIcon = badge.icon
  const openAnswer = isOpenType(answer.question_type)
  const hasChoices = answer.choices.length > 0
  const gradingComplete = answer.points_earned !== null
  const typeKey = answer.question_type ?? 'multiple_choice'
  const typeLabel = TYPE_LABEL[typeKey] ?? 'Question'
  const typeStyle = TYPE_ICON[typeKey] ?? TYPE_ICON.multiple_choice
  const TypeIcon = typeStyle.icon
  const previewSource = answer.title?.trim() || answer.content
  const preview = previewSource.replace(/\s+/g, ' ').trim()
  const correctChoices = answer.choices.filter((choice) => choice.is_correct === true)

  return (
    <div
      className={`overflow-hidden rounded-xl border-2 bg-card transition ${
        isOpen
          ? 'border-blue-500 shadow-lg ring-4 ring-blue-500/10 dark:border-blue-400'
          : 'border-border shadow-sm hover:shadow-md'
      }`}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isOpen}
        className={`flex w-full items-center gap-3 p-3 text-left sm:gap-4 sm:p-4 ${isOpen ? 'bg-blue-50/60 dark:bg-blue-500/10' : ''}`}
      >
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-muted text-lg font-bold">
          {String(index + 1).padStart(2, '0')}
        </span>
        <span className={`hidden h-11 w-11 shrink-0 items-center justify-center rounded-full sm:flex ${typeStyle.className}`}>
          <TypeIcon className="h-5 w-5" />
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            <span>{typeLabel}</span>
            <span>•</span>
            <span>
              {answer.points} point{answer.points === 1 ? '' : 's'}
            </span>
            {answer.time_spent_seconds > 0 ? (
              <>
                <span>•</span>
                <span>{formatClock(answer.time_spent_seconds)} spent</span>
              </>
            ) : null}
            {risks && risks.length > 0 ? (
              <>
                <span>•</span>
                <span className="font-medium text-amber-600 dark:text-amber-400">
                  {risks.length} risk{risks.length === 1 ? '' : 's'}: {riskLabelList(risks)}
                </span>
              </>
            ) : null}
          </div>
          <p className="mt-0.5 truncate font-semibold">{preview}</p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-medium ${badge.badgeClass}`}
          >
            <BadgeIcon className="h-4 w-4" />
            <span className="hidden sm:inline">{badge.label}</span>
          </span>
          {answer.auto_graded && gradingComplete ? (
            <span className="hidden rounded-full bg-sky-100 px-2 py-0.5 text-xs font-medium text-sky-700 md:inline dark:bg-sky-500/15 dark:text-sky-300">
              Auto-graded
            </span>
          ) : null}
          {gradingComplete ? (
            <span className="rounded-full bg-muted px-3 py-1 text-sm font-semibold">
              {answer.points_earned} / {answer.points}
            </span>
          ) : null}
          {isOpen ? (
            <ChevronUp className="h-5 w-5 text-muted-foreground" />
          ) : (
            <ChevronDown className="h-5 w-5 text-muted-foreground" />
          )}
        </div>
      </button>

      {isOpen ? (
        <div className="space-y-4 border-t bg-muted/20 p-4 sm:p-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Question</p>
            <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed">{answer.content}</p>
          </div>

          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Your answer</p>
            {!hasChoices ? (
              answer.answer_text ? (
                <pre className="mt-1 max-h-80 overflow-auto whitespace-pre-wrap rounded-lg border bg-card p-3 font-mono text-sm">
                  {answer.answer_text}
                </pre>
              ) : (
                <p className="mt-1 text-sm italic text-muted-foreground">No answer submitted.</p>
              )
            ) : (
              <div className="mt-2 space-y-2">
                {answer.choices.map((choice) => {
                  const selected = choice.id === answer.choice_id
                  const correct = choice.is_correct === true
                  return (
                    <div
                      key={choice.id}
                      className={`flex items-center gap-2 rounded-lg border p-3 text-sm ${
                        correct
                          ? 'border-emerald-300 bg-emerald-50 dark:border-emerald-500/40 dark:bg-emerald-500/10'
                          : selected
                            ? 'border-rose-300 bg-rose-50 dark:border-rose-500/40 dark:bg-rose-500/10'
                            : 'bg-card'
                      }`}
                    >
                      {correct ? <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" /> : null}
                      {selected && !correct ? <XCircle className="h-4 w-4 shrink-0 text-rose-600" /> : null}
                      <span className="flex-1">{choice.content}</span>
                      {selected ? (
                        <span className="rounded-full bg-background px-2 py-0.5 text-xs font-medium">Your answer</span>
                      ) : null}
                      {correct && !selected ? (
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                          Correct
                        </span>
                      ) : null}
                    </div>
                  )
                })}
                {!answer.choice_id ? (
                  <p className="text-sm italic text-muted-foreground">You did not answer this question.</p>
                ) : null}
              </div>
            )}
          </div>

          {correctChoices.length > 0 && answer.choices[0]?.is_correct !== null ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 dark:border-emerald-500/30 dark:bg-emerald-500/10">
              <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                Correct answer
              </p>
              <p className="mt-1 text-sm">{correctChoices.map((choice) => choice.content).join(' · ')}</p>
            </div>
          ) : null}

          <div className="rounded-lg border bg-card p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Grading result</p>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              {gradingComplete ? (
                <p className="text-2xl font-bold">
                  {answer.points_earned}
                  <span className="ml-1 text-sm font-normal text-muted-foreground">/ {answer.points} points</span>
                </p>
              ) : (
                <p className="text-sm text-muted-foreground">Not graded yet</p>
              )}
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${meta.badgeClass}`}
              >
                {meta.label}
              </span>
            </div>
            {answer.graded_at ? (
              <p className="mt-2 text-xs text-muted-foreground">Graded {formatDateTime(answer.graded_at)}</p>
            ) : null}
          </div>

          {openAnswer ? (
            <div className="rounded-lg border bg-card p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Instructor feedback
              </p>
              {!gradingComplete ? (
                <p className="mt-1 text-sm text-muted-foreground">
                  Your instructor has not graded this answer yet. Your score may change.
                </p>
              ) : (
                <div className="mt-2 space-y-3">
                  <p className="text-sm font-medium">
                    {answer.points_earned} / {answer.points} points awarded
                  </p>
                  {answer.rubric?.trim() ? (
                    <div>
                      <p className="text-xs font-semibold text-muted-foreground">Grading rubric</p>
                      <p className="mt-1 whitespace-pre-wrap text-sm">{answer.rubric}</p>
                    </div>
                  ) : null}
                  {answer.feedback?.trim() ? (
                    <div>
                      <p className="text-xs font-semibold text-muted-foreground">Comment from your instructor</p>
                      <p className="mt-1 whitespace-pre-wrap text-sm">{answer.feedback}</p>
                    </div>
                  ) : (
                    <p className="text-sm italic text-muted-foreground">No comment was left for this answer.</p>
                  )}
                  {answer.auto_graded ? (
                    <p className="rounded-md bg-sky-50 p-2 text-xs text-sky-700 dark:bg-sky-500/10 dark:text-sky-300">
                      This score was graded automatically and is provisional. Your instructor may still adjust it.
                    </p>
                  ) : null}
                </div>
              )}
            </div>
          ) : answer.feedback?.trim() ? (
            <div className="rounded-lg border bg-card p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Instructor feedback
              </p>
              <p className="mt-1 whitespace-pre-wrap text-sm">{answer.feedback}</p>
            </div>
          ) : null}

          {answer.explanation?.trim() ? (
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Explanation</p>
              <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed">{answer.explanation}</p>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
