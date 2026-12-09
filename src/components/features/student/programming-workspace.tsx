import { useEffect, useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  FileText,
  Loader2,
  Play,
  Terminal,
  XCircle,
} from 'lucide-react'
import { CodeEditor } from '@/components/features/student/code-editor'
import { Button } from '@/components/ui/button'
import type { CodeRunResult, ExamQuestionPublic } from '@/lib/types'
import { cn } from '@/lib/utils'

type Pane = 'tests' | 'output'

const FILE_NAMES: Record<string, string> = {
  python: 'main.py',
  java: 'Main.java',
  cpp: 'main.cpp',
  c: 'main.c',
  javascript: 'main.js',
}

const LANGUAGE_LABELS: Record<string, string> = {
  python: 'Python',
  java: 'Java',
  cpp: 'C++',
  c: 'C',
  javascript: 'JavaScript',
}

interface ProgrammingWorkspaceProps {
  question: ExamQuestionPublic
  index: number
  total: number
  language: string
  value: string
  onChange: (text: string) => void
  result: CodeRunResult | null
  running: boolean
  onRun: () => void
  error: string | null
}

/**
 * CodeChum-style three-panel programming exam workspace.
 * Left: problem statement · Middle: code editor · Right: tests and output.
 * It only rearranges existing question data and handlers; the cloud runner,
 * run counter, grading and hidden test cases stay untouched.
 */
export function ProgrammingWorkspace({
  question,
  index,
  total,
  language,
  value,
  onChange,
  result,
  running,
  onRun,
  error,
}: ProgrammingWorkspaceProps) {
  const [pane, setPane] = useState<Pane>('tests')
  const [selectedTest, setSelectedTest] = useState(0)
  // Bumped on each new result so the pass/fail animations replay.
  const [runId, setRunId] = useState(0)

  const sampleTests = question.sample_tests ?? []
  const languageLabel = LANGUAGE_LABELS[language] ?? language
  const fileName = FILE_NAMES[language] ?? 'main.txt'

  // After a run, bring the student to the results without hiding the editor.
  useEffect(() => {
    if (result) {
      setPane('output')
      setRunId((n) => n + 1)
    }
  }, [result])

  const passed = result?.passed ?? 0
  const totalTests = result?.total ?? 0
  const allPassed = !!result && totalTests > 0 && passed === totalTests

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,25fr)_minmax(0,50fr)_minmax(0,25fr)]">
      {/* ------------------------------------------------ LEFT: problem */}
      <section
        aria-label="Problem statement"
        className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-[#2b2b2b] bg-[#1e1e1e] text-[#c9c9c9] lg:h-full"
      >
        <header className="flex shrink-0 items-center gap-2 border-b border-[#2b2b2b] bg-[#252526] px-3.5 py-2.5">
          <FileText className="h-3.5 w-3.5 shrink-0 text-[#75beff]" />
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#c9c9c9]">
            Instructions
          </span>
          <span className="ml-auto shrink-0 rounded border border-[#3c3c3c] bg-[#1e1e1e] px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-[#9d9d9d]">
            {question.points} pt{question.points === 1 ? '' : 's'}
          </span>
        </header>

        <div className="select-text min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-[13px] leading-relaxed">
          <div className="space-y-1">
            <p className="text-[11px] font-medium uppercase tracking-wider text-[#858585]">
              Question {index + 1} of {total}
            </p>
            <h2 className="text-base font-semibold leading-snug text-white">
              {question.category?.trim() || 'Programming challenge'}
            </h2>
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px] text-[#9d9d9d]">
              <span className="rounded bg-[#2d2d2d] px-1.5 py-0.5 font-mono text-[#4ec9b0]">
                {languageLabel}
              </span>
              <span className="capitalize">{question.difficulty}</span>
            </div>
          </div>

          <ProblemSection title="Problem">
            <p className="whitespace-pre-line text-[13px] leading-relaxed text-[#d4d4d4]">
              {question.content}
            </p>
          </ProblemSection>

          {sampleTests.length > 0 ? (
            <ProblemSection title="Sample input and output">
              <div className="space-y-2">
                {sampleTests.map((test, i) => (
                  <div key={i} className="overflow-hidden rounded-md border border-[#333] bg-[#252526]">
                    <div className="border-b border-[#333] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#858585]">
                      Sample {i + 1}
                    </div>
                    <div className="space-y-1.5 p-2.5">
                      <CodeBlock label="Input" value={test.stdin.trim() ? test.stdin : '(no input)'} />
                      <CodeBlock label="Expected output" value={test.expected_output} />
                    </div>
                  </div>
                ))}
              </div>
            </ProblemSection>
          ) : null}

          <ProblemSection title="Scoring">
            <p className="text-[12px] leading-relaxed text-[#9d9d9d]">
              Run the sample tests as often as you like. Your answer is graded against the hidden test
              cases when you submit the exam, so hidden inputs and outputs are never shown.
            </p>
          </ProblemSection>
        </div>
      </section>

      {/* ------------------------------------------------ MIDDLE: editor */}
      <section
        aria-label="Code editor"
        className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-[#2b2b2b] bg-[#1e1e1e] lg:h-full"
      >
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[#2b2b2b] bg-[#252526] px-3 py-2">
          <span className="flex items-center gap-1.5 text-[11px] font-medium text-[#cccccc]">
            <Terminal className="h-3.5 w-3.5 text-[#75beff]" />
            {fileName}
          </span>
          <div className="ml-auto flex items-center gap-2">
            <span className="hidden text-[10px] text-[#858585] sm:inline">Ctrl+Enter to run</span>
            <Button
              type="button"
              size="sm"
              onClick={onRun}
              disabled={running}
              className="h-7 gap-1.5 bg-[#0e639c] px-2.5 text-[12px] font-medium text-white hover:bg-[#1177bb]"
            >
              {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
              {running ? 'Running…' : 'Run sample tests'}
            </Button>
          </div>
        </div>

        <div className="min-h-[320px] flex-1 sm:min-h-[380px] lg:min-h-0">
          <CodeEditor
            value={value}
            language={language}
            onChange={onChange}
            onRun={onRun}
            running={running}
            fillHeight
          />
        </div>
      </section>

      {/* ------------------------------------------------ RIGHT: tests */}
      <section
        aria-label="Tests and output"
        className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-[#2b2b2b] bg-[#1e1e1e] lg:h-full"
      >
        <div className="flex shrink-0 items-stretch border-b border-[#2b2b2b] bg-[#252526]">
          <PaneTab active={pane === 'tests'} onClick={() => setPane('tests')}>
            Tests
            {sampleTests.length > 0 ? (
              <span className="ml-1 rounded bg-[#3c3c3c] px-1 text-[10px] tabular-nums text-[#cccccc]">
                {sampleTests.length}
              </span>
            ) : null}
          </PaneTab>
          <PaneTab active={pane === 'output'} onClick={() => setPane('output')}>
            Output
            {result ? (
              <span
                className={cn(
                  'ml-1 h-1.5 w-1.5 rounded-full',
                  allPassed ? 'bg-emerald-400' : 'bg-rose-400',
                )}
                aria-hidden
              />
            ) : null}
          </PaneTab>
        </div>

        {running ? (
          <div className="h-0.5 shrink-0 overflow-hidden bg-[#2b2b2b]" role="progressbar" aria-label="Running">
            <div className="h-full w-1/3 bg-[#0e639c] motion-safe:animate-progress" />
          </div>
        ) : null}

        <div className="select-text min-h-0 flex-1 overflow-y-auto p-3">
          {error ? (
            <div className="mb-3 flex items-start gap-2 rounded-md border border-rose-500/40 bg-rose-500/10 p-2.5 text-[12px] text-rose-300">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          ) : null}

          {pane === 'tests' ? (
            sampleTests.length === 0 ? (
              <EmptyState text="This question has no visible sample tests." />
            ) : (
              <div className="space-y-2">
                {running ? (
                  <div className="flex items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-2.5 text-[12px] text-amber-300 motion-safe:animate-pulse">
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                    Running sample tests…
                  </div>
                ) : null}
                {sampleTests.map((test, i) => {
                  const verdict = result?.tests[i]
                  const ok = verdict?.verdict === 'accepted'
                  const selected = selectedTest === i
                  return (
                    <div
                      key={`${runId}-${i}`}
                      className={cn(
                        'overflow-hidden rounded-md border bg-[#252526]',
                        selected ? 'border-[#0e639c]' : 'border-[#333]',
                        verdict ? (ok ? 'motion-safe:animate-test-pass' : 'motion-safe:animate-test-fail') : null,
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedTest(i)}
                        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left"
                      >
                        <ChevronDown
                          className={cn(
                            'h-3 w-3 shrink-0 text-[#858585] transition-transform',
                            selected ? 'rotate-0' : '-rotate-90',
                          )}
                        />
                        <span className="text-[12px] font-medium text-[#d4d4d4]">Test {i + 1}</span>
                        {verdict ? (
                          <span
                            className={cn(
                              'ml-auto flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide',
                              ok
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-rose-500/15 text-rose-300',
                            )}
                          >
                            {ok ? (
                              <CheckCircle2 className="h-3 w-3" />
                            ) : (
                              <XCircle className="h-3 w-3" />
                            )}
                            {ok ? 'Passed' : 'Failed'}
                          </span>
                        ) : (
                          <span className="ml-auto text-[10px] uppercase tracking-wide text-[#858585]">
                            Not run
                          </span>
                        )}
                      </button>
                      {selected ? (
                        <div className="space-y-2 border-t border-[#333] p-2.5">
                          <CodeBlock label="Input" value={test.stdin.trim() ? test.stdin : '(no input)'} />
                          <CodeBlock label="Expected output" value={test.expected_output} />
                        </div>
                      ) : null}
                    </div>
                  )
                })}
              </div>
            )
          ) : null}

          {pane === 'output' ? (
            running ? (
              <RunningState />
            ) : !result ? (
              <EmptyState text="Run the sample tests to see the result here." />
            ) : (
              <div className="space-y-2.5">
                <div
                  className={cn(
                    'rounded-md border p-2.5 motion-safe:animate-slide-in',
                    allPassed
                      ? 'border-emerald-500/40 bg-emerald-500/10'
                      : 'border-rose-500/40 bg-rose-500/10',
                  )}
                >
                  <p
                    className={cn(
                      'flex items-center gap-1.5 text-[13px] font-semibold',
                      allPassed ? 'text-emerald-300' : 'text-rose-300',
                    )}
                  >
                    {allPassed ? <CheckCircle2 className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
                    {passed} of {totalTests} sample test{totalTests === 1 ? '' : 's'} passed
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#9d9d9d]">
                    {allPassed ? 'All visible tests passed.' : 'Check the failed tests below.'}
                  </p>
                </div>

                {result.tests.map((test, i) => {
                  const ok = test.verdict === 'accepted'
                  return (
                    <div
                      key={`${runId}-out-${i}`}
                      className={cn(
                        'rounded-md border bg-[#252526] p-2.5',
                        ok ? 'border-emerald-500/30' : 'border-rose-500/30',
                        ok ? 'motion-safe:animate-test-pass' : 'motion-safe:animate-test-fail',
                      )}
                    >
                      <p
                        className={cn(
                          'flex items-center gap-1.5 text-[12px] font-medium',
                          ok ? 'text-emerald-300' : 'text-rose-300',
                        )}
                      >
                        {ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
                        Test {i + 1}: {ok ? 'Passed' : 'Failed'}
                      </p>
                      <div className="mt-2 space-y-1.5">
                        <CodeBlock
                          label="Your output"
                          value={test.output?.trim() ? test.output : '(no output)'}
                          tone={ok ? 'default' : 'bad'}
                        />
                        {!ok ? (
                          <>
                            <CodeBlock label="Expected output" value={test.expected_output ?? ''} />
                            {test.error?.trim() ? (
                              <CodeBlock label="Error" value={test.error} tone="bad" />
                            ) : null}
                          </>
                        ) : null}
                      </div>
                    </div>
                  )
                })}

                <p className="pt-1 text-[10px] leading-relaxed text-[#858585]">
                  Only visible sample tests run here. Hidden tests score your answer when you submit.
                </p>
              </div>
            )
          ) : null}
        </div>
      </section>
    </div>
  )
}

function ProblemSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-[#858585]">{title}</p>
      {children}
    </div>
  )
}

function CodeBlock({
  label,
  value,
  tone = 'default',
}: {
  label: string
  value: string
  tone?: 'default' | 'bad'
}) {
  return (
    <div className="space-y-0.5">
      <p className="text-[10px] uppercase tracking-wide text-[#858585]">{label}</p>
      <pre
        className={cn(
          'max-h-40 overflow-auto whitespace-pre-wrap break-words rounded border px-2 py-1.5 font-mono text-[11.5px] leading-relaxed',
          tone === 'bad'
            ? 'border-rose-500/30 bg-rose-500/5 text-rose-200'
            : 'border-[#333] bg-[#1e1e1e] text-[#ce9178]',
        )}
      >
        {value}
      </pre>
    </div>
  )
}

function PaneTab({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex flex-1 items-center justify-center gap-0.5 border-b-2 px-2 py-2 text-[11px] font-medium uppercase tracking-wide transition-colors',
        active
          ? 'border-[#0e639c] text-white'
          : 'border-transparent text-[#9d9d9d] hover:text-[#cccccc]',
      )}
    >
      {children}
    </button>
  )
}

function RunningState() {
  return (
    <div className="space-y-2.5" aria-live="polite">
      <div className="flex items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-2.5 text-[12px] text-amber-300">
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
        Running your code on the sample tests…
      </div>
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="space-y-2 rounded-md border border-[#333] bg-[#252526] p-2.5 motion-safe:animate-pulse"
          style={{ animationDelay: `${i * 140}ms` }}
        >
          <div className="h-2.5 w-24 rounded bg-[#3c3c3c]" />
          <div className="h-2 w-full rounded bg-[#333]" />
          <div className="h-2 w-3/4 rounded bg-[#333]" />
        </div>
      ))}
    </div>
  )
}

function EmptyState({ text }: { text: string }) {
  return (
    <p className="rounded-md border border-dashed border-[#3c3c3c] p-3 text-[12px] leading-relaxed text-[#858585]">
      {text}
    </p>
  )
}
