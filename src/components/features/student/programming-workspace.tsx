import { useEffect, useRef, useState } from 'react'
import {
  CheckCircle2,
  ChevronDown,
  FileText,
  ListChecks,
  Loader2,
  Palette,
  RotateCcw,
  Terminal,
  Trash2,
} from 'lucide-react'
import { CodeEditor } from '@/components/features/student/code-editor'
import { EDITOR_THEMES, getEditorTheme, useEditorTheme } from '@/components/features/student/editor-themes'
import { Button } from '@/components/ui/button'
import type { CodeRunResult, ExamQuestionPublic, ProgrammingTestCase } from '@/lib/types'
import { cn } from '@/lib/utils'

type Pane = 'output' | 'tests'

interface Layout {
  /** Width of the instructions panel, in percent of the workspace. */
  left: number
  /** Width of the output panel, in percent of the workspace. */
  right: number
}

const LAYOUT_KEY = 'safe-exam.editor-layout'
const DEFAULT_LAYOUT: Layout = { left: 25, right: 25 }

// Panel limits. They are checked against the live workspace width while dragging.
const MIN_LEFT_PX = 220
const MIN_EDITOR_PX = 350
const MIN_RIGHT_PX = 250
const MAX_SIDE_PCT = 40
const MAX_EDITOR_PCT = 65

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)

function readLayout(): Layout {
  try {
    const raw = localStorage.getItem(LAYOUT_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Layout>
      const left = Number(parsed.left)
      const right = Number(parsed.right)
      if (Number.isFinite(left) && Number.isFinite(right)) {
        const l = clamp(left, 15, MAX_SIDE_PCT)
        const r = clamp(right, 15, Math.max(15, Math.min(MAX_SIDE_PCT, 100 - l - 20)))
        return { left: l, right: r }
      }
    }
  } catch {
    // Ignore a broken saved layout and use the defaults.
  }
  return DEFAULT_LAYOUT
}

function saveLayout(layout: Layout) {
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout))
  } catch {
    // Remembering the layout is optional.
  }
}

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

/** Turns a runner message into a short, honest error label. */
function classifyError(message: string): string {
  const text = message.toLowerCase()
  if (text.includes('time limit') || text.includes('timed out') || text.includes('timeout')) {
    return 'Time limit exceeded'
  }
  if (text.includes('compil') || text.includes('syntax error')) return 'Compilation error'
  if (
    text.includes('runtime') ||
    text.includes('traceback') ||
    text.includes('exception') ||
    text.includes('segmentation') ||
    text.includes('signal')
  ) {
    return 'Runtime error'
  }
  return 'Execution failed'
}

/** True when the error looks like the program read input but got none. */
function looksLikeMissingInput(message: string): boolean {
  const text = message.toLowerCase()
  return (
    text.includes('eof') ||
    text.includes('end of file') ||
    text.includes('nosuchelement') ||
    text.includes('no line found') ||
    text.includes('expected input')
  )
}

interface ProgrammingWorkspaceProps {
  question: ExamQuestionPublic
  index: number
  total: number
  language: string
  value: string
  onChange: (text: string) => void
  /** Result of the explicit Check Test Cases run. */
  testResult: CodeRunResult | null
  checking: boolean
  onCheckTests: () => void
  testError: string | null
  /** Result of the last Run Code execution. */
  runResult: CodeRunResult | null
  runRunning: boolean
  /** Starts the program once, with the custom input. */
  onRun: () => void
  runError: string | null
  /** Custom standard input for Run Code. */
  stdin: string
  onStdinChange: (text: string) => void
  onClearOutput: () => void
}

/**
 * CodeChum-style three-panel programming exam workspace.
 * Left: problem statement · Middle: code editor · Right: Output / Test Cases.
 * Run Code executes the student's code once, with the custom input shown in the
 * terminal. Test cases run only when the student clicks Check Test Cases.
 * Panel widths and the
 * editor theme are remembered per browser. The cloud runner, run limits,
 * grading and hidden test cases stay untouched.
 */
export function ProgrammingWorkspace({
  question,
  index,
  total,
  language,
  value,
  onChange,
  testResult,
  checking,
  onCheckTests,
  testError,
  runResult,
  runRunning,
  onRun,
  runError,
  stdin,
  onStdinChange,
  onClearOutput,
}: ProgrammingWorkspaceProps) {
  const [pane, setPane] = useState<Pane>('output')
  const [selectedTest, setSelectedTest] = useState(0)
  // Tracks each Check Test Cases execution so every card can play its own
  // pass/fail animation exactly once per run.
  const { runId, shownResult, isLive, markShown } = useTestRun(question.question_id, checking, testResult)
  const [themeId, setThemeId] = useEditorTheme()
  const theme = getEditorTheme(themeId)

  // The custom input box, focused when the program asks for a value.
  const stdinRef = useRef<HTMLTextAreaElement>(null)
  // Run Code pressed with an empty Custom Input box.
  const [needsInput, setNeedsInput] = useState(false)

  // Draggable panel widths, kept as percentages so they follow the window size.
  const [layout, setLayout] = useState<Layout>(readLayout)
  const [dragging, setDragging] = useState<'left' | 'right' | null>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{
    side: 'left' | 'right'
    startX: number
    startLeft: number
    startRight: number
    width: number
  } | null>(null)
  const layoutRef = useRef(layout)
  layoutRef.current = layout

  const startDrag = (side: 'left' | 'right') => (event: React.PointerEvent<HTMLDivElement>) => {
    const width = gridRef.current?.getBoundingClientRect().width ?? 0
    if (!width) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = {
      side,
      startX: event.clientX,
      startLeft: layoutRef.current.left,
      startRight: layoutRef.current.right,
      width,
    }
    setDragging(side)
    document.body.style.cursor = 'col-resize'
  }

  const moveDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag) return
    const deltaPct = ((event.clientX - drag.startX) / drag.width) * 100
    const minLeft = (MIN_LEFT_PX / drag.width) * 100
    const minRight = (MIN_RIGHT_PX / drag.width) * 100
    const minMid = (MIN_EDITOR_PX / drag.width) * 100

    if (drag.side === 'left') {
      const lower = Math.max(minLeft, 100 - drag.startRight - MAX_EDITOR_PCT)
      const upper = Math.max(lower, Math.min(MAX_SIDE_PCT, 100 - drag.startRight - minMid))
      setLayout({ left: clamp(drag.startLeft + deltaPct, lower, upper), right: drag.startRight })
    } else {
      const lower = Math.max(minRight, 100 - drag.startLeft - MAX_EDITOR_PCT)
      const upper = Math.max(lower, Math.min(MAX_SIDE_PCT, 100 - drag.startLeft - minMid))
      setLayout({ left: drag.startLeft, right: clamp(drag.startRight - deltaPct, lower, upper) })
    }
  }

  const endDrag = () => {
    if (!dragRef.current) return
    dragRef.current = null
    setDragging(null)
    document.body.style.cursor = ''
    saveLayout(layoutRef.current)
  }

  const nudge = (side: 'left' | 'right') => (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 5 : 1
    const direction = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
    if (!direction) return
    event.preventDefault()
    const current = layoutRef.current
    const next: Layout =
      side === 'left'
        ? {
            left: clamp(current.left + direction * step, 15, Math.min(MAX_SIDE_PCT, 100 - current.right - 20)),
            right: current.right,
          }
        : {
            left: current.left,
            right: clamp(current.right - direction * step, 15, Math.min(MAX_SIDE_PCT, 100 - current.left - 20)),
          }
    setLayout(next)
    saveLayout(next)
  }

  const resetLayout = () => {
    setLayout({ ...DEFAULT_LAYOUT })
    saveLayout(DEFAULT_LAYOUT)
  }

  const midPct = Math.max(20, 100 - layout.left - layout.right)

  const sampleTests = question.sample_tests ?? []
  // Every test case, hidden ones included. Older payloads only send samples.
  const allTests: ProgrammingTestCase[] =
    question.test_cases && question.test_cases.length > 0
      ? question.test_cases
      : sampleTests.map((test) => ({ ...test, is_sample: true }))
  // Check Test Cases returns one verdict per test, in the same order as this
  // list. Older responses with sample results only fall back to sample order.
  let sampleIndex = -1
  const testsWithVerdict = allTests.map((test, i) => {
    let verdictIndex = -1
    if (shownResult) {
      if (shownResult.tests.length === allTests.length) verdictIndex = i
      else if (test.is_sample) {
        sampleIndex += 1
        verdictIndex = sampleIndex
      }
    }
    return { test, verdictIndex }
  })
  const languageLabel = LANGUAGE_LABELS[language] ?? language
  const fileName = FILE_NAMES[language] ?? 'main.txt'

  // Each question starts on the Output tab with its own saved state.
  useEffect(() => {
    setPane('output')
    setSelectedTest(0)
    setNeedsInput(false)
  }, [question.question_id])

  // Running the code always brings the terminal into view.
  useEffect(() => {
    if (runRunning || runResult) setPane('output')
  }, [runRunning, runResult])

  // Remember which cards already showed their verdict in this run. A card that
  // mounts later (for example when the student returns to the Test Cases tab)
  // then renders settled instead of replaying its animation.
  useEffect(() => {
    markShown(
      testsWithVerdict.flatMap(({ verdictIndex }, i) =>
        verdictIndex >= 0 && shownResult?.tests[verdictIndex] ? [i] : [],
      ),
    )
  })

  const passed = testResult?.passed ?? 0
  const totalTests = testResult?.total ?? 0
  const allPassed = !!testResult && totalTests > 0 && passed === totalTests
  const outputTest = runResult?.tests[0]
  const outputText = outputTest?.output ?? ''
  const compileOrRunError = outputTest?.error?.trim() ?? ''
  const terminalError = runError ?? compileOrRunError
  const duration = outputTest?.time ?? null
  const missingInput = !!terminalError && looksLikeMissingInput(terminalError)
  // The program stopped because it read past the end of the input. It is
  // waiting for the next value, not broken.
  const awaitingInput = missingInput && !runRunning

  /**
   * Starts the program once. An empty Custom Input box stops the run first, so
   * the program never executes without the value it reads.
   */
  const requestRun = () => {
    if (runRunning) return
    setPane('output')
    if (!stdin.trim()) {
      setNeedsInput(true)
      requestAnimationFrame(() => stdinRef.current?.focus())
      return
    }
    setNeedsInput(false)
    onRun()
  }

  /** For programs that read no input. */
  const runWithoutInput = () => {
    if (runRunning) return
    setNeedsInput(false)
    onRun()
  }

  // Put the caret in the Custom Input box when the program asks for a value.
  useEffect(() => {
    if (!awaitingInput) return
    const frame = requestAnimationFrame(() => stdinRef.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [awaitingInput, runResult])

  return (
    <div
      ref={gridRef}
      style={{
        ...theme.vars,
        ...({
          '--w-left': `${layout.left}fr`,
          '--w-mid': `${midPct}fr`,
          '--w-right': `${layout.right}fr`,
        } as Record<string, string>),
        colorScheme: theme.dark ? 'dark' : 'light',
      }}
      className={cn(
        'relative isolate grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,var(--w-left))_10px_minmax(0,var(--w-mid))_10px_minmax(0,var(--w-right))] lg:gap-0',
        theme.glass && 'overflow-hidden rounded-2xl bg-[#0B1120] p-3',
      )}
    >
      {theme.glass ? (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 -z-10"
          style={{
            background:
              'radial-gradient(720px circle at 15% -10%, rgba(96, 165, 250, 0.18), transparent 60%), radial-gradient(680px circle at 90% 110%, rgba(167, 139, 250, 0.18), transparent 60%), #0B1120',
          }}
        />
      ) : null}
      {/* ------------------------------------------------ LEFT: problem */}
      <section
        aria-label="Problem statement"
        className={cn(
          'flex min-h-0 flex-col overflow-hidden border border-[var(--ed-border)] bg-[var(--ed-left)] text-[var(--ed-text-2)] lg:h-full',
          theme.glass
            ? 'rounded-2xl backdrop-blur-xl shadow-[0_18px_50px_-18px_rgba(2,6,23,0.9)]'
            : 'rounded-xl',
        )}
      >
        <header className="flex shrink-0 items-center gap-2 border-b border-[var(--ed-border)] bg-[var(--ed-surface)] px-3.5 py-2.5">
          <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--ed-accent)]" />
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ed-text-2)]">
            Instructions
          </span>
          <span className="ml-auto shrink-0 rounded border border-[var(--ed-border-soft)] bg-[var(--ed-left)] px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-[var(--ed-muted)]">
            {question.points} pt{question.points === 1 ? '' : 's'}
          </span>
        </header>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-[13px] leading-relaxed">
          <div className="space-y-1">
            <p className="text-[11px] font-medium uppercase tracking-wider text-[var(--ed-subtle)]">
              Question {index + 1} of {total}
            </p>
            <h2 className="text-base font-semibold leading-snug text-[var(--ed-text)]">
              {question.title?.trim() || question.category?.trim() || 'Programming challenge'}
            </h2>
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px] text-[var(--ed-muted)]">
              <span className="rounded bg-[var(--ed-chip)] px-1.5 py-0.5 font-mono text-[var(--tok-type)]">
                {languageLabel}
              </span>
              <span className="capitalize">{question.difficulty}</span>
            </div>
          </div>

          <ProblemSection title="Problem">
            <p className="whitespace-pre-line text-[13px] leading-relaxed text-[var(--ed-text-2)]">
              {question.content}
            </p>
          </ProblemSection>

          {sampleTests.length > 0 ? (
            <ProblemSection title="Sample input and output">
              <div className="overflow-hidden rounded-md border border-[var(--ed-border-soft)] bg-[var(--ed-surface-2)]">
                <div className="space-y-1.5 p-2.5">
                  <CodeBlock
                    label="Sample input"
                    value={sampleTests[0].stdin.trim() ? sampleTests[0].stdin : '(no input)'}
                  />
                  <CodeBlock label="Expected output" value={sampleTests[0].expected_output} />
                </div>
              </div>
            </ProblemSection>
          ) : null}

          <ProblemSection title="Scoring">
            <p className="text-[12px] leading-relaxed text-[var(--ed-muted)]">
              Use Run Code to try your program. Use Check Test Cases to test it on every test case,
              hidden ones too. Hidden test cases show their input and their pass
              or fail result, but their expected output stays private. Your answer is graded against
              every test case when you submit the exam.
            </p>
          </ProblemSection>
        </div>
      </section>

      <PanelDivider
        label="Resize instructions panel"
        dragging={dragging === 'left'}
        onPointerDown={startDrag('left')}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onKeyDown={nudge('left')}
      />

      {/* ------------------------------------------------ MIDDLE: editor */}
      <section
        aria-label="Code editor"
        className={cn(
          'flex min-h-0 flex-col overflow-hidden border border-[var(--ed-border)] bg-[var(--ed-editor-panel)] lg:h-full',
          theme.glass
            ? 'rounded-2xl backdrop-blur-xl shadow-[0_18px_50px_-18px_rgba(2,6,23,0.9)]'
            : 'rounded-xl',
        )}
      >
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--ed-border)] bg-[var(--ed-surface)] px-3 py-2">
          <span className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--ed-text-2)]">
            <Terminal className="h-3.5 w-3.5 text-[var(--ed-accent)]" />
            {fileName}
          </span>
          <div className="ml-auto flex items-center gap-2">
            <label className="flex items-center gap-1.5 text-[10px] text-[var(--ed-muted)]">
              <Palette className="h-3.5 w-3.5 shrink-0 text-[var(--ed-accent)]" />
              <span className="font-medium">Editor Theme</span>
              <select
                value={themeId}
                onChange={(event) => setThemeId(event.target.value)}
                aria-label="Editor Theme"
                className="rounded border border-[var(--ed-border-soft)] bg-[var(--ed-surface-2)] px-1.5 py-1 text-[10px] font-medium text-[var(--ed-text-2)] outline-none hover:border-[var(--ed-accent)] focus:border-[var(--ed-accent)]"
              >
                {EDITOR_THEMES.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={resetLayout}
              title="Reset panel widths to 25 / 50 / 25"
              className="flex items-center gap-1 rounded border border-[var(--ed-border-soft)] bg-[var(--ed-surface-2)] px-1.5 py-1 text-[10px] font-medium text-[var(--ed-muted)] transition-colors hover:border-[var(--ed-accent)] hover:text-[var(--ed-text-2)]"
            >
              <RotateCcw className="h-3 w-3 shrink-0" />
              <span className="hidden xl:inline">Reset Layout</span>
            </button>
            <Button
              type="button"
              size="sm"
              onClick={requestRun}
              disabled={runRunning}
              title="Run your code (Ctrl+Enter)"
              className="h-7 gap-2 rounded-md bg-[var(--ed-accent-strong)] px-3 text-[12px] font-semibold text-white hover:bg-[var(--ed-accent-strong-hover)]"
            >
              {runRunning ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Running…
                </>
              ) : (
                <>
                  Run
                  <span className="flex items-center gap-1 text-[10px] font-medium text-white/60">
                    Ctrl <span className="font-mono text-[11px]">↵</span>
                  </span>
                </>
              )}
            </Button>
          </div>
        </div>

        <div className="min-h-[320px] flex-1 sm:min-h-[380px] lg:min-h-0">
          <CodeEditor
            value={value}
            language={language}
            onChange={onChange}
            onRun={requestRun}
            running={runRunning}
            fillHeight
          />
        </div>
      </section>

      <PanelDivider
        label="Resize output panel"
        dragging={dragging === 'right'}
        onPointerDown={startDrag('right')}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onKeyDown={nudge('right')}
      />

      {/* ------------------------------------------------ RIGHT: output / tests */}
      <section
        aria-label="Output and test cases"
        className={cn(
          'flex min-h-0 flex-col overflow-hidden border border-[var(--ed-border)] bg-[var(--ed-right)] lg:h-full',
          theme.glass
            ? 'rounded-2xl backdrop-blur-xl shadow-[0_18px_50px_-18px_rgba(2,6,23,0.9)]'
            : 'rounded-xl',
        )}
      >
        <div className="flex shrink-0 items-stretch border-b border-[var(--ed-border)] bg-[var(--ed-surface)]">
          <PaneTab active={pane === 'output'} onClick={() => setPane('output')}>
            Output
            {runRunning ? (
              <Loader2 className="ml-1 h-2.5 w-2.5 animate-spin" aria-hidden />
            ) : awaitingInput ? (
              <span className="ml-1 h-1.5 w-1.5 rounded-full bg-[var(--ed-warn-text)]" aria-hidden />
            ) : terminalError ? (
              <span className="ml-1 h-1.5 w-1.5 rounded-full bg-[var(--ed-fail-text)]" aria-hidden />
            ) : runResult ? (
              <span className="ml-1 h-1.5 w-1.5 rounded-full bg-[var(--ed-pass-text)]" aria-hidden />
            ) : null}
          </PaneTab>
          <PaneTab active={pane === 'tests'} onClick={() => setPane('tests')}>
            Test Cases
            {allTests.length > 0 ? (
              <span className="ml-1 rounded bg-[var(--ed-chip)] px-1 text-[10px] tabular-nums text-[var(--ed-text-2)]">
                {allTests.length}
              </span>
            ) : null}
          </PaneTab>
        </div>

        {runRunning || checking ? (
          <div className="h-0.5 shrink-0 overflow-hidden bg-[var(--ed-border)]" role="progressbar" aria-label="Running">
            <div className="h-full w-1/3 bg-[var(--ed-accent)] motion-safe:animate-progress" />
          </div>
        ) : null}

        {pane === 'output' ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--ed-border)] bg-[var(--ed-surface-2)] px-2.5 py-1.5">
              <Terminal className="h-3.5 w-3.5 shrink-0 text-[var(--ed-accent)]" />
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ed-text-2)]">
                Terminal
              </span>
              <StatusPill
                running={runRunning}
                waiting={awaitingInput}
                failed={!!terminalError && !awaitingInput}
                hasResult={!!runResult}
              />
              {duration ? (
                <span className="font-mono text-[10px] tabular-nums text-[var(--ed-subtle)]">{duration}</span>
              ) : null}
              <button
                type="button"
                onClick={onClearOutput}
                disabled={!runResult && !runError}
                className="ml-auto flex items-center gap-1 rounded border border-[var(--ed-border-soft)] bg-[var(--ed-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ed-muted)] transition-colors hover:border-[var(--ed-accent)] hover:text-[var(--ed-text-2)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Trash2 className="h-3 w-3 shrink-0" />
                Clear Output
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-2.5">
              <div className="space-y-1">
                <label
                  htmlFor="custom-stdin"
                  className="text-[10px] font-semibold uppercase tracking-wider text-[var(--ed-subtle)]"
                >
                  Custom Input
                </label>
                <textarea
                  ref={stdinRef}
                  id="custom-stdin"
                  value={stdin}
                  onChange={(event) => {
                    onStdinChange(event.target.value)
                    if (needsInput) setNeedsInput(false)
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                      event.preventDefault()
                      requestRun()
                    }
                  }}
                  rows={3}
                  spellCheck={false}
                  placeholder="Type the input your program reads, one value per line, for example:&#10;Juan Dela Cruz&#10;19"
                  aria-label="Custom input (stdin)"
                  className={cn(
                    'w-full resize-y rounded-md border bg-[var(--ed-editor)] px-2 py-1.5 font-mono text-[12px] leading-relaxed text-[var(--tok-plain)] outline-none placeholder:text-[var(--ed-subtle)]',
                    needsInput || awaitingInput
                      ? 'border-[var(--ed-accent)] ring-1 ring-[var(--ed-accent)]'
                      : 'border-[var(--ed-border-soft)] focus:border-[var(--ed-accent)]',
                  )}
                />
              </div>

              <div className="space-y-1">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--ed-subtle)]">
                  Program Output
                </p>
                <div className="overflow-hidden rounded-md border border-[#1F2937] bg-[#0B0F14]">
                  {runRunning ? (
                    <div className="flex items-center gap-2 px-2.5 py-3 font-mono text-[11.5px] text-[#93A4B8]">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Running your code…
                    </div>
                  ) : (
                    <pre className="max-h-[45vh] overflow-auto whitespace-pre-wrap break-words px-2.5 py-2 font-mono text-[11.5px] leading-relaxed text-[#D7E0EA]">
                      {outputText.trim()
                        ? outputText
                        : awaitingInput
                          ? '(the program is waiting for your input)'
                          : runResult
                            ? '(the program printed no output)'
                            : '(no output yet — click Run Code)'}
                    </pre>
                  )}
                </div>
              </div>

              {needsInput ? (
                <p className="text-[11px] leading-relaxed text-[var(--ed-muted)]" role="alert">
                  Custom Input is empty. Type the value the program reads above, one value per line,
                  then click Run Code.{' '}
                  <button
                    type="button"
                    onClick={runWithoutInput}
                    className="font-medium text-[var(--ed-accent)] underline underline-offset-2 hover:text-[var(--ed-text)]"
                  >
                    My program reads no input
                  </button>
                </p>
              ) : awaitingInput ? (
                <p className="text-[11px] leading-relaxed text-[var(--ed-muted)]">
                  The program asks for input. Type the value in Custom Input above, one value per
                  line, then click Run Code.
                </p>
              ) : null}

              {awaitingInput ? null : terminalError ? (
                <div className="space-y-1">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--ed-fail-text)]">
                    {runError ? 'Execution failed' : classifyError(terminalError)}
                  </p>
                  <pre
                    role="alert"
                    className="max-h-[35vh] overflow-auto whitespace-pre-wrap break-words rounded-md border border-[#7F1D1D] bg-[#1A0E11] px-2.5 py-2 font-mono text-[11.5px] leading-relaxed text-[#FCA5A5]"
                  >
                    {terminalError}
                  </pre>
                </div>
              ) : runResult ? (
                <p className="flex items-center gap-1.5 text-[11px] text-[var(--ed-pass-text)]">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  Finished with no errors.
                </p>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="shrink-0 space-y-1.5 border-b border-[var(--ed-border)] bg-[var(--ed-surface-2)] p-2.5">
              <Button
                type="button"
                size="sm"
                onClick={onCheckTests}
                disabled={checking || runRunning}
                className="h-8 w-full gap-1.5 bg-[var(--ed-accent-strong)] text-[12px] font-medium text-white hover:bg-[var(--ed-accent-strong-hover)]"
              >
                {checking ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ListChecks className="h-3.5 w-3.5" />
                )}
                {checking ? 'Checking Test Cases…' : 'Check Test Cases'}
              </Button>
              <p
                className={cn(
                  'text-[10px] leading-relaxed',
                  testError
                    ? 'text-[var(--ed-fail-text)]'
                    : allPassed
                      ? 'text-[var(--ed-pass-text)]'
                      : 'text-[var(--ed-subtle)]',
                )}
                aria-live="polite"
              >
                {checking
                  ? 'Checking Test Cases: running your code on every test case.'
                  : testError
                    ? `Evaluation failed. ${testError}`
                    : testResult
                      ? `Evaluation completed: ${passed} of ${totalTests} test case${totalTests === 1 ? '' : 's'} passed.`
                      : 'Ready to check. Test cases run only when you click this button.'}
              </p>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              {allTests.length === 0 ? (
                <EmptyState text="This question has no test cases." />
              ) : (
                <div className="space-y-2">
                  <style dangerouslySetInnerHTML={{ __html: VERDICT_CSS }} />
                  {testsWithVerdict.map(({ test, verdictIndex }, i) => {
                    const verdict = verdictIndex >= 0 ? shownResult?.tests[verdictIndex] : undefined
                    const status: TestCardStatus = verdict
                      ? verdict.verdict === 'accepted'
                        ? 'pass'
                        : 'fail'
                      : checking
                        ? 'checking'
                        : 'idle'
                    return (
                      <TestCaseCard
                        key={`${question.question_id}-${i}`}
                        index={i}
                        test={test}
                        verdict={verdict}
                        status={status}
                        live={isLive(i)}
                        runId={runId}
                        selected={selectedTest === i}
                        onToggle={() => setSelectedTest((prev) => (prev === i ? -1 : i))}
                      />
                    )
                  })}
                  <p className="pt-1 text-[10px] leading-relaxed text-[var(--ed-subtle)]">
                    Check Test Cases runs every test case, hidden ones too. A hidden test shows its
                    input and its pass or fail result, but never its expected output.
                  </p>
                </div>
              )}
            </div>
          </div>
        )}
      </section>

    </div>
  )
}

function StatusPill({
  running,
  waiting,
  failed,
  hasResult,
}: {
  running: boolean
  waiting: boolean
  failed: boolean
  hasResult: boolean
}) {
  const label = running ? 'Running' : waiting ? 'Waiting' : failed ? 'Failed' : hasResult ? 'Finished' : 'Idle'
  return (
    <span
      className={cn(
        'flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide',
        running || waiting
          ? 'bg-[var(--ed-warn-bg)] text-[var(--ed-warn-text)]'
          : failed
            ? 'bg-[var(--ed-fail-bg)] text-[var(--ed-fail-text)]'
            : hasResult
              ? 'bg-[var(--ed-pass-bg)] text-[var(--ed-pass-text)]'
              : 'bg-[var(--ed-chip)] text-[var(--ed-muted)]',
      )}
    >
      {label}
    </span>
  )
}

function PanelDivider({
  label,
  dragging,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onKeyDown,
}: {
  label: string
  dragging: boolean
  onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void
  onPointerMove: (event: React.PointerEvent<HTMLDivElement>) => void
  onPointerUp: () => void
  onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => void
}) {
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}
      className="group relative hidden cursor-col-resize touch-none select-none items-center justify-center outline-none lg:flex"
    >
      <span
        aria-hidden
        className={cn(
          'h-full w-px transition-all',
          dragging
            ? 'w-0.5 bg-[var(--ed-accent)]'
            : 'bg-[var(--ed-border)] group-hover:w-0.5 group-hover:bg-[var(--ed-accent)] group-focus-visible:w-0.5 group-focus-visible:bg-[var(--ed-accent)]',
        )}
      />
    </div>
  )
}

function ProblemSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--ed-subtle)]">{title}</p>
      {children}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/*  Test case result animation                                                */
/* -------------------------------------------------------------------------- */

type TestCardStatus = 'idle' | 'checking' | 'pass' | 'fail'
type TestVerdict = CodeRunResult['tests'][number]

interface RunState {
  questionId: string
  checking: boolean
  /** Changes every time a new execution begins (or the question changes). */
  runId: number
  /** True once this component has seen a run start, so results are "live". */
  armed: boolean
  /** The result that was on screen when the run began. It belongs to the previous run. */
  stale: CodeRunResult | null
}

/**
 * Tracks Check Test Cases executions so each card animates exactly once per run.
 *
 * - A run begins when `checking` turns true. The previous run's verdicts are
 *   hidden from that moment, which resets every card to its spinner.
 * - Results that were already there when the workspace mounted, or when the
 *   student switched questions, render settled with no animation.
 * - `isLive(i)` is true until card `i` has shown its verdict once in this run.
 *   Results may arrive together or one by one; each card is judged on its own.
 */
function useTestRun(questionId: string, checking: boolean, testResult: CodeRunResult | null) {
  const [run, setRun] = useState<RunState>(() => ({
    questionId,
    checking,
    runId: 0,
    armed: checking,
    stale: checking ? testResult : null,
  }))

  // Adjusting state while rendering is the sanctioned way to react to a prop
  // change without an extra frame of stale UI.
  let current = run
  if (run.questionId !== questionId) {
    current = {
      questionId,
      checking,
      runId: run.runId + 1,
      armed: checking,
      stale: checking ? testResult : null,
    }
    setRun(current)
  } else if (run.checking !== checking) {
    current = checking
      ? { ...run, checking, runId: run.runId + 1, armed: true, stale: testResult }
      : { ...run, checking }
    setRun(current)
  }

  const shownRef = useRef<{ runId: number; indices: Set<number> }>({ runId: current.runId, indices: new Set() })

  const shownResult = testResult && testResult === current.stale ? null : testResult

  const isLive = (index: number) => {
    if (!current.armed) return false
    const record = shownRef.current
    return !(record.runId === current.runId && record.indices.has(index))
  }

  const markShown = (indices: number[]) => {
    const record = shownRef.current
    if (record.runId !== current.runId) {
      record.runId = current.runId
      record.indices = new Set()
    }
    for (const index of indices) record.indices.add(index)
  }

  return { runId: current.runId, shownResult, isLive, markShown }
}

interface TestCaseCardProps {
  index: number
  test: ProgrammingTestCase
  verdict: TestVerdict | undefined
  status: TestCardStatus
  /** True while this card has not yet shown its verdict in the current run. */
  live: boolean
  runId: number
  selected: boolean
  onToggle: () => void
}

const BADGE_BASE =
  'ml-auto flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] uppercase tracking-wide transition-colors duration-300 ease-in-out motion-reduce:transition-none'

const BADGE_TONE: Record<TestCardStatus, string> = {
  idle: 'border-transparent font-normal text-[var(--ed-subtle)]',
  checking: 'border-transparent bg-[var(--ed-warn-bg)] font-semibold text-[var(--ed-warn-text)]',
  pass: 'border-[var(--ed-pass-border)] bg-[var(--ed-editor)] font-semibold text-[var(--ed-pass-text)]',
  fail: 'border-[var(--ed-fail-border)] bg-[var(--ed-editor)] font-semibold text-[var(--ed-fail-text)]',
}

const BADGE_LABEL: Record<TestCardStatus, string> = {
  idle: 'Not run',
  checking: 'Checking',
  pass: 'Passed',
  fail: 'Failed',
}

/**
 * One test case. It owns its own animation, so cards never affect each other.
 * The top-to-bottom colour sweep is a ::before overlay (see VERDICT_CSS) that
 * is switched on by the data attributes below.
 */
function TestCaseCard({ index, test, verdict, status, live, runId, selected, onToggle }: TestCaseCardProps) {
  const hasVerdict = status === 'pass' || status === 'fail'
  const ok = status === 'pass'

  // Decide once, when the verdict first appears, whether this card plays its
  // animation. Later rerenders reuse that decision, so they can never restart
  // it. The latch clears when the card goes back to Checking or Not run.
  const latch = useRef({ shown: false, play: false })
  if (!hasVerdict) {
    latch.current.shown = false
    latch.current.play = false
  } else if (!latch.current.shown) {
    latch.current.shown = true
    latch.current.play = live
  }
  const play = hasVerdict && latch.current.play

  return (
    <div
      data-verdict={hasVerdict ? status : undefined}
      data-play={play ? 'true' : undefined}
      className={cn(
        'sx-card relative overflow-hidden rounded-md border bg-[var(--ed-surface-2)]',
        !hasVerdict && (selected ? 'border-[var(--ed-accent)]' : 'border-[var(--ed-border-soft)]'),
      )}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={selected}
        className="relative z-10 flex w-full items-center gap-2 px-2.5 py-1.5 text-left"
      >
        <ChevronDown
          className={cn(
            'h-3 w-3 shrink-0 text-[var(--ed-subtle)] transition-transform',
            selected ? 'rotate-0' : '-rotate-90',
          )}
        />
        <span className="text-[12px] font-medium text-[var(--ed-text-2)]">Test {index + 1}</span>
        {!test.is_sample ? (
          <span className="rounded bg-[var(--ed-chip)] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--ed-muted)]">
            Hidden
          </span>
        ) : null}
        <span aria-live="polite" className={cn(BADGE_BASE, BADGE_TONE[status])}>
          {status !== 'idle' ? <VerdictIcon key={runId} status={status} play={play} /> : null}
          {BADGE_LABEL[status]}
        </span>
      </button>
      {selected ? (
        <div className="relative z-10 space-y-2 border-t border-[var(--ed-border-soft)] p-2.5">
          <CodeBlock label="Input" value={test.stdin.trim() ? test.stdin : '(no input)'} />
          {test.is_sample ? (
            <CodeBlock label="Expected output" value={test.expected_output ?? ''} />
          ) : (
            <div className="space-y-0.5">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--ed-text-2)]">
                Expected output
              </p>
              <p className="rounded border border-dashed border-[var(--ed-border-soft)] bg-[var(--ed-editor)] px-2 py-1.5 text-[11.5px] leading-relaxed text-[var(--ed-muted)]">
                Hidden. This output is not shown to students.
              </p>
            </div>
          )}
          {verdict && test.is_sample ? (
            <>
              <CodeBlock
                label="Your output"
                value={verdict.output?.trim() ? verdict.output : '(no output)'}
                tone={ok ? 'default' : 'bad'}
              />
              {!ok && verdict.error?.trim() ? <CodeBlock label="Error" value={verdict.error} tone="bad" /> : null}
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

/**
 * Spinner that turns into a check or an X. The spinner scales down and fades
 * while the ring and the mark draw themselves in, all within ~300ms. It stays
 * mounted (and spinning) until that fade finishes, then removes itself.
 */
function VerdictIcon({ status, play }: { status: Exclude<TestCardStatus, 'idle'>; play: boolean }) {
  // Only a card that actually showed a spinner has one to transform.
  const [hadSpinner] = useState(status === 'checking')
  const [spinnerGone, setSpinnerGone] = useState(false)
  const showSpinner = hadSpinner && !spinnerGone && (status === 'checking' || play)

  return (
    <span className="sx-icon" data-status={status} data-play={play ? 'true' : undefined} aria-hidden="true">
      {showSpinner ? (
        <span
          className="sx-layer sx-layer-spin"
          onAnimationEnd={(event) => {
            if (event.animationName === 'sx-spinner-out') setSpinnerGone(true)
          }}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round">
            <circle cx="12" cy="12" r="9.5" opacity="0.25" />
            <circle cx="12" cy="12" r="9.5" pathLength={100} strokeDasharray="72 28" />
          </svg>
        </span>
      ) : null}
      {status !== 'checking' ? (
        <span className="sx-layer sx-layer-mark">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
            <circle className="sx-draw sx-ring" cx="12" cy="12" r="9.5" pathLength={1} transform="rotate(-90 12 12)" />
            {status === 'pass' ? (
              <path className="sx-draw sx-glyph" d="M7.5 12.5l3 3 6-6.5" pathLength={1} />
            ) : (
              <>
                <path className="sx-draw sx-glyph" d="M8.75 8.75l6.5 6.5" pathLength={1} />
                <path className="sx-draw sx-glyph sx-glyph-2" d="M15.25 8.75l-6.5 6.5" pathLength={1} />
              </>
            )}
          </svg>
        </span>
      ) : null}
    </span>
  )
}

/**
 * Scoped styles for the test case cards. Base rules describe the settled
 * look; animation only runs while `data-play="true"` is set on the card or
 * icon, and that attribute is latched per card (see TestCaseCard).
 */
const VERDICT_CSS = `
.sx-card{isolation:isolate;transition:border-color 300ms ease-in-out}
.sx-card::before{
  content:"";position:absolute;inset:0;z-index:0;pointer-events:none;
  background:var(--sx-tint,transparent);
  opacity:0;transform:scaleY(0);transform-origin:top;
  transition:transform 220ms ease-in-out,opacity 220ms ease-in-out;
}
.sx-card[data-verdict="pass"]{
  --sx-tint:linear-gradient(to bottom,rgb(52 211 153 / .36),rgb(16 185 129 / .18));
  border-color:rgb(16 185 129 / .45);
}
.sx-card[data-verdict="fail"]{
  --sx-tint:linear-gradient(to bottom,rgb(248 113 113 / .34),rgb(239 68 68 / .16));
  border-color:rgb(239 68 68 / .45);
}
.sx-card[data-verdict]::before{opacity:.55;transform:scaleY(1)}
.sx-card[data-play="true"]{transition-delay:450ms}
.sx-card[data-play="true"]::before{transition:none;animation:sx-sweep 700ms ease-in-out both}

@keyframes sx-sweep{
  from{opacity:1;transform:scaleY(0)}
  to{opacity:.55;transform:scaleY(1)}
}

.sx-icon{position:relative;display:inline-block;width:12px;height:12px;flex:none}
.sx-layer{position:absolute;inset:0;display:block;transform-origin:center}
.sx-layer svg{display:block;width:100%;height:100%;overflow:visible}
.sx-layer-spin{opacity:0}
.sx-icon[data-status="checking"] .sx-layer-spin{opacity:1}
.sx-layer-spin svg{animation:sx-spin 800ms linear infinite}
.sx-icon[data-play="true"] .sx-layer-spin{animation:sx-spinner-out 300ms ease-in-out both}
.sx-draw{fill:none;stroke-dasharray:1;stroke-dashoffset:0}
.sx-icon[data-play="true"] .sx-layer-mark{animation:sx-mark-in 300ms ease-in-out both}
.sx-icon[data-play="true"] .sx-ring{animation:sx-draw 300ms ease-in-out both}
.sx-icon[data-play="true"] .sx-glyph{animation:sx-draw 160ms ease-in-out 100ms both}
.sx-icon[data-play="true"] .sx-glyph-2{animation-delay:140ms}

@keyframes sx-spin{to{transform:rotate(360deg)}}
@keyframes sx-spinner-out{
  from{opacity:1;transform:scale(1)}
  to{opacity:0;transform:scale(.5)}
}
@keyframes sx-mark-in{
  from{opacity:0;transform:scale(.55)}
  to{opacity:1;transform:scale(1)}
}
@keyframes sx-draw{from{stroke-dashoffset:1}to{stroke-dashoffset:0}}

@media (prefers-reduced-motion:reduce){
  .sx-card,
  .sx-card[data-play="true"]{transition:none}
  .sx-card::before,
  .sx-card[data-play="true"]::before{transition:none;animation:none}
  .sx-layer-spin svg,
  .sx-icon[data-play="true"] .sx-layer-spin,
  .sx-icon[data-play="true"] .sx-layer-mark,
  .sx-icon[data-play="true"] .sx-ring,
  .sx-icon[data-play="true"] .sx-glyph{animation:none}
}
`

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
      <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--ed-text-2)]">
        {label}
      </p>
      <pre
        className={cn(
          'max-h-40 overflow-auto whitespace-pre-wrap break-words rounded border px-2 py-1.5 font-mono text-[11.5px] leading-relaxed',
          tone === 'bad'
            ? 'border-[var(--ed-fail-border)] bg-[var(--ed-editor-panel)] text-[var(--ed-text)]'
            : 'border-[var(--ed-border-soft)] bg-[var(--ed-editor)] text-[var(--tok-string)]',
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
          ? 'border-[var(--ed-accent)] text-[var(--ed-text)]'
          : 'border-transparent text-[var(--ed-muted)] hover:text-[var(--ed-text-2)]',
      )}
    >
      {children}
    </button>
  )
}

function EmptyState({ text }: { text: string }) {
  return (
    <p className="rounded-md border border-dashed border-[var(--ed-border-soft)] p-3 text-[12px] leading-relaxed text-[var(--ed-subtle)]">
      {text}
    </p>
  )
}