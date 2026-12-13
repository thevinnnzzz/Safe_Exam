import { useMemo, useRef, useState } from 'react'
import { Code2 } from 'lucide-react'
import { cn } from '@/lib/utils'

type TokenType =
  | 'plain'
  | 'keyword'
  | 'type'
  | 'function'
  | 'variable'
  | 'string'
  | 'number'
  | 'comment'
  | 'operator'
  | 'bracket'

interface Token {
  start: number
  end: number
  type: TokenType
}

interface LangConfig {
  label: string
  indent: number
  lineComment: string | null
  blockComment: [string, string] | null
  tripleQuote: boolean
  template: boolean
  preprocessor: boolean
  keywords: Set<string>
  types: Set<string>
  constants: Set<string>
}

const words = (list: string) => new Set(list.split(/\s+/).filter(Boolean))

const LANGS: Record<string, LangConfig> = {
  python: {
    label: 'Python',
    indent: 4,
    lineComment: '#',
    blockComment: null,
    tripleQuote: true,
    template: false,
    preprocessor: false,
    keywords: words(`and as assert async await break class continue def del elif else except finally
      for from global if import in is lambda nonlocal not or pass raise return try while with yield match case`),
    types: words(`int float str bool list dict set tuple bytes object complex frozenset bytearray`),
    constants: words('True False None NotImplemented Ellipsis'),
  },
  java: {
    label: 'Java',
    indent: 4,
    lineComment: '//',
    blockComment: ['/*', '*/'],
    tripleQuote: false,
    template: false,
    preprocessor: false,
    keywords: words(`abstract assert break case catch class continue default do else enum extends final
      finally for goto if implements import instanceof interface native new package private protected public
      return static strictfp super switch synchronized this throw throws transient try volatile while var record
      sealed permits yield`),
    types: words(`boolean byte char double float int long short void String Integer Double Boolean Character
      Long Float Object List Map Set ArrayList HashMap HashSet Scanner System StringBuilder Math`),
    constants: words('true false null'),
  },
  cpp: {
    label: 'C++',
    indent: 4,
    lineComment: '//',
    blockComment: ['/*', '*/'],
    tripleQuote: false,
    template: false,
    preprocessor: true,
    keywords: words(`auto break case catch class const constexpr continue default delete do else enum explicit
      extern for friend goto if inline namespace new noexcept operator override private protected public return
      sizeof static static_assert static_cast struct switch template this throw try typedef typename union using
      virtual volatile while`),
    types: words(`bool char double float int long short signed unsigned void size_t string vector map set pair
      queue stack deque array wchar_t uint8_t uint32_t int64_t std cout cin cerr endl`),
    constants: words('true false nullptr NULL'),
  },
  c: {
    label: 'C',
    indent: 4,
    lineComment: '//',
    blockComment: ['/*', '*/'],
    tripleQuote: false,
    template: false,
    preprocessor: true,
    keywords: words(`auto break case const continue default do else enum extern for goto if inline register
      restrict return sizeof static struct switch typedef union volatile while`),
    types: words(`char double float int long short signed unsigned void size_t ssize_t FILE bool int8_t
      int16_t int32_t int64_t uint8_t uint32_t printf scanf malloc free`),
    constants: words('true false NULL'),
  },
  javascript: {
    label: 'JavaScript',
    indent: 2,
    lineComment: '//',
    blockComment: ['/*', '*/'],
    tripleQuote: false,
    template: true,
    preprocessor: false,
    keywords: words(`async await break case catch class const continue debugger default delete do else export
      extends finally for from function get if import in instanceof let new of return set static super switch
      this throw try typeof var void while with yield`),
    types: words(`Array Boolean Date Error Map Math Number Object Promise RegExp Set String Symbol JSON console
      BigInt`),
    constants: words('true false null undefined NaN Infinity'),
  },
}

// Colors come from the theme variables set by ProgrammingWorkspace.
const TOKEN_COLORS: Record<TokenType, string> = {
  plain: 'var(--tok-plain)',
  keyword: 'var(--tok-keyword)',
  type: 'var(--tok-type)',
  function: 'var(--tok-function)',
  variable: 'var(--tok-variable)',
  string: 'var(--tok-string)',
  number: 'var(--tok-number)',
  comment: 'var(--tok-comment)',
  operator: 'var(--tok-operator)',
  bracket: 'var(--tok-bracket)',
}

const WORD_START = /[A-Za-z_$]/
const WORD_CHAR = /[A-Za-z0-9_$]/
const OPERATORS = '+-*/%=<>!&|^~?:.,;@'
const BRACKETS = '(){}[]'

function tokenize(code: string, cfg: LangConfig): Token[] {
  const tokens: Token[] = []
  const push = (start: number, end: number, type: TokenType) => {
    if (end > start) tokens.push({ start, end, type })
  }

  let i = 0
  while (i < code.length) {
    const ch = code[i]

    if (cfg.lineComment && code.startsWith(cfg.lineComment, i)) {
      const nl = code.indexOf('\n', i)
      const end = nl === -1 ? code.length : nl
      push(i, end, 'comment')
      i = end
      continue
    }

    if (cfg.blockComment && code.startsWith(cfg.blockComment[0], i)) {
      const close = code.indexOf(cfg.blockComment[1], i + cfg.blockComment[0].length)
      const end = close === -1 ? code.length : close + cfg.blockComment[1].length
      push(i, end, 'comment')
      i = end
      continue
    }

    if (cfg.tripleQuote && (code.startsWith('"""', i) || code.startsWith("'''", i))) {
      const quote = code.slice(i, i + 3)
      const close = code.indexOf(quote, i + 3)
      const end = close === -1 ? code.length : close + 3
      push(i, end, 'string')
      i = end
      continue
    }

    if (ch === '"' || ch === "'" || (cfg.template && ch === '`')) {
      let end = i + 1
      while (end < code.length) {
        if (code[end] === '\\') {
          end += 2
          continue
        }
        if (code[end] === ch) {
          end += 1
          break
        }
        if (code[end] === '\n' && ch !== '`') break
        end += 1
      }
      const safeEnd = Math.min(end, code.length)
      push(i, safeEnd, 'string')
      i = safeEnd
      continue
    }

    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(code[i + 1] ?? ''))) {
      let end = i + 1
      while (end < code.length && /[0-9a-fA-FxXoObB_.]/.test(code[end])) end += 1
      push(i, end, 'number')
      i = end
      continue
    }

    if (WORD_START.test(ch)) {
      let end = i + 1
      while (end < code.length && WORD_CHAR.test(code[end])) end += 1
      const word = code.slice(i, end)

      let before = end
      while (before < code.length && (code[before] === ' ' || code[before] === '\t')) before += 1

      let type: TokenType = 'variable'
      if (cfg.constants.has(word)) type = 'number'
      else if (cfg.keywords.has(word)) type = 'keyword'
      else if (cfg.types.has(word)) type = 'type'
      else if (code[before] === '(') type = 'function'

      push(i, end, type)
      i = end
      continue
    }

    if (ch === '#' && cfg.preprocessor) {
      let end = i + 1
      while (end < code.length && WORD_CHAR.test(code[end])) end += 1
      push(i, end, 'keyword')
      i = end
      continue
    }

    if (BRACKETS.includes(ch)) {
      push(i, i + 1, 'bracket')
      i += 1
      continue
    }

    if (OPERATORS.includes(ch)) {
      push(i, i + 1, 'operator')
      i += 1
      continue
    }

    let end = i
    while (
      end < code.length &&
      !WORD_START.test(code[end]) &&
      !/[0-9"'`(){}[\]+\-*/%=<>!&|^~?:.,;@#\n]/.test(code[end])
    ) {
      end += 1
    }
    if (end === i) end = i + 1
    push(i, end, 'plain')
    i = end
  }

  return tokens
}

interface Segment {
  text: string
  type: TokenType
}

function buildLines(code: string, tokens: Token[]): Segment[][] {
  const lines: Segment[][] = [[]]
  for (const token of tokens) {
    const pieces = code.slice(token.start, token.end).split('\n')
    pieces.forEach((piece, index) => {
      if (index > 0) lines.push([])
      if (piece) lines[lines.length - 1].push({ text: piece, type: token.type })
    })
  }
  return lines
}

function caretInfo(value: string, position: number) {
  const before = value.slice(0, position)
  const line = before.split('\n').length
  const column = position - before.lastIndexOf('\n')
  return { line, column }
}

/** Indices of the bracket pair next to the caret, using tokens so brackets
 *  inside strings and comments are ignored. */
function matchingBrackets(tokens: Token[], value: string, position: number): Set<number> {
  const brackets = tokens.filter((t) => t.type === 'bracket')
  let index = brackets.findIndex((t) => t.start === position)
  if (index === -1) index = brackets.findIndex((t) => t.start === position - 1)
  if (index === -1) return new Set<number>()

  const char = value[brackets[index].start]
  const open = '([{'
  const close = ')]}'
  const isOpen = open.includes(char)
  if (!isOpen && !close.includes(char)) return new Set<number>()
  const pairOpen = isOpen ? char : open[close.indexOf(char)]
  const pairClose = isOpen ? close[open.indexOf(char)] : char

  let depth = 0
  if (isOpen) {
    for (let i = index; i < brackets.length; i += 1) {
      const c = value[brackets[i].start]
      if (c === pairOpen) depth += 1
      else if (c === pairClose) depth -= 1
      if (depth === 0) return new Set([brackets[index].start, brackets[i].start])
    }
  } else {
    for (let i = index; i >= 0; i -= 1) {
      const c = value[brackets[i].start]
      if (c === pairClose) depth += 1
      else if (c === pairOpen) depth -= 1
      if (depth === 0) return new Set([brackets[index].start, brackets[i].start])
    }
  }
  return new Set<number>()
}

const LINE_HEIGHT = 22
const PAD = 12

interface CodeEditorProps {
  value: string
  language: string
  onChange: (value: string) => void
  onRun?: () => void
  running?: boolean
  /** Stretch to the height of the parent instead of a fixed editor height. */
  fillHeight?: boolean
}

export function CodeEditor({
  value,
  language,
  onChange,
  onRun,
  running = false,
  fillHeight = false,
}: CodeEditorProps) {
  const cfg = LANGS[language] ?? LANGS.python
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const [scroll, setScroll] = useState({ top: 0, left: 0 })
  const [caret, setCaret] = useState(0)

  const tokens = useMemo(() => tokenize(value, cfg), [value, cfg])
  const lines = useMemo(() => buildLines(value, tokens), [value, tokens])
  const lineStarts = useMemo(() => {
    const starts: number[] = []
    let offset = 0
    for (const segments of lines) {
      starts.push(offset)
      for (const segment of segments) offset += segment.text.length
      offset += 1
    }
    return starts
  }, [lines])
  const matches = useMemo(() => matchingBrackets(tokens, value, caret), [tokens, value, caret])

  const position = caretInfo(value, caret)
  const lineCount = String(lines.length).length
  const gutterWidth = Math.max(48, lineCount * 8 + 28)

  const applyChange = (next: string, caretAt: number) => {
    onChange(next)
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (!el) return
      el.selectionStart = el.selectionEnd = caretAt
      setCaret(caretAt)
    })
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const el = event.currentTarget
    const start = el.selectionStart
    const end = el.selectionEnd

    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && onRun) {
      event.preventDefault()
      if (!running) onRun()
      return
    }

    if (event.key === 'Tab') {
      event.preventDefault()
      if (event.shiftKey) {
        const lineStart = value.lastIndexOf('\n', start - 1) + 1
        const line = value.slice(lineStart, end)
        const removable = line.match(new RegExp(`^ {1,${cfg.indent}}`))?.[0].length ?? 0
        if (!removable) return
        const next = value.slice(0, lineStart) + value.slice(lineStart + removable)
        applyChange(next, Math.max(lineStart, start - removable))
        return
      }
      const spaces = ' '.repeat(cfg.indent)
      applyChange(value.slice(0, start) + spaces + value.slice(end), start + spaces.length)
      return
    }

    if (event.key === 'Enter') {
      event.preventDefault()
      const lineStart = value.lastIndexOf('\n', start - 1) + 1
      const currentLine = value.slice(lineStart, start)
      const indent = currentLine.match(/^[ \t]*/)?.[0] ?? ''
      const trimmed = currentLine.trimEnd()
      const extra = /[{([]$/.test(trimmed) || (cfg.label === 'Python' && trimmed.endsWith(':')) ? ' '.repeat(cfg.indent) : ''
      const insertion = `\n${indent}${extra}`
      applyChange(value.slice(0, start) + insertion + value.slice(end), start + insertion.length)
    }
  }

  return (
    <div
      className={cn(
        'overflow-hidden border border-[var(--ed-border)] bg-[var(--ed-editor)]',
        fillHeight ? 'flex h-full min-h-0 flex-col rounded-none border-0' : 'rounded-lg shadow-sm',
      )}
    >
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--ed-border)] bg-[var(--ed-surface)] px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <Code2 className="h-3.5 w-3.5 shrink-0 text-[var(--ed-accent)]" />
          <span className="truncate text-xs font-medium text-[var(--ed-text-2)]">{cfg.label}</span>
          <span className="rounded border border-[var(--ed-border-soft)] bg-[var(--ed-editor)] px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-[var(--ed-muted)]">
            Editor
          </span>
        </div>
        <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--ed-subtle)]">
          Ln {position.line}, Col {position.column}
        </span>
      </div>

      <div className={cn('relative flex', fillHeight ? 'min-h-0 flex-1' : 'h-[320px] sm:h-[380px]')}>
        <div
          className="shrink-0 select-none overflow-hidden border-r border-[var(--ed-border)] bg-[var(--ed-editor)] py-3 text-right font-mono text-[13px] leading-[22px] tabular-nums text-[var(--ed-ln)]"
          style={{ width: gutterWidth }}
          aria-hidden
        >
          <div style={{ transform: `translateY(${-scroll.top}px)` }}>
            {lines.map((_, index) => {
              const active = index + 1 === position.line
              return (
                <div
                  key={index}
                  className="pr-3"
                  style={{
                    height: LINE_HEIGHT,
                    color: active ? 'var(--ed-ln-active)' : 'var(--ed-ln)',
                  }}
                >
                  {index + 1}
                </div>
              )
            })}
          </div>
        </div>

        <div className="relative min-w-0 flex-1 overflow-hidden">
          <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
            <pre
              className="absolute left-0 top-0 m-0 whitespace-pre p-3 font-mono text-[13px] leading-[22px]"
              style={{ transform: `translate(${-scroll.left}px, ${-scroll.top}px)`, tabSize: cfg.indent }}
            >
              <div
                className="absolute left-0 bg-[var(--ed-active-line)]"
                style={{ top: PAD + (position.line - 1) * LINE_HEIGHT, height: LINE_HEIGHT, width: 4000 }}
              />
              {lines.map((segments, lineIndex) => (
                <div key={lineIndex} style={{ height: LINE_HEIGHT, lineHeight: `${LINE_HEIGHT}px` }}>
                  {segments.length === 0 ? '\u00a0' : null}
                  {segments.map((segment, segmentIndex) => (
                    <HighlightedSegment
                      key={segmentIndex}
                      segment={segment}
                      lineStart={lineStarts[lineIndex] ?? 0}
                      matches={matches}
                    />
                  ))}
                </div>
              ))}
            </pre>
          </div>

          <textarea
            ref={textareaRef}
            value={value}
            onChange={(event) => {
              onChange(event.target.value)
              setCaret(event.target.selectionStart)
            }}
            onKeyDown={handleKeyDown}
            onKeyUp={(event) => setCaret(event.currentTarget.selectionStart)}
            onClick={(event) => setCaret(event.currentTarget.selectionStart)}
            onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
            onScroll={(event) =>
              setScroll({ top: event.currentTarget.scrollTop, left: event.currentTarget.scrollLeft })
            }
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            wrap="off"
            aria-label={`Code editor, ${cfg.label}`}
            placeholder="Write your program here…"
            className="absolute inset-0 h-full w-full resize-none whitespace-pre bg-transparent p-3 font-mono text-[13px] leading-[22px] text-transparent caret-[var(--ed-caret)] outline-none selection:bg-[var(--ed-selection)] placeholder:text-[var(--ed-subtle)]"
            style={{ tabSize: cfg.indent }}
          />
        </div>
      </div>

      <div className="flex shrink-0 items-center justify-between gap-3 bg-[var(--ed-status)] px-3 py-1 text-[11px] text-[var(--ed-status-text)]">
        <span className="font-medium">{cfg.label}</span>
        <span className="flex items-center gap-3">
          <span>Spaces: {cfg.indent}</span>
          <span className="hidden sm:inline">UTF-8</span>
          <span className="hidden sm:inline">LF</span>
        </span>
      </div>
    </div>
  )
}

function HighlightedSegment({
  segment,
  lineStart,
  matches,
}: {
  segment: Segment
  lineStart: number
  matches: Set<number>
}) {
  const parts: { text: string; matched: boolean }[] = []
  let buffer = ''
  let bufferMatch = false

  for (let i = 0; i < segment.text.length; i += 1) {
    const isMatch = matches.has(lineStart + i)
    if (buffer && isMatch !== bufferMatch) {
      parts.push({ text: buffer, matched: bufferMatch })
      buffer = ''
    }
    bufferMatch = isMatch
    buffer += segment.text[i]
  }
  if (buffer) parts.push({ text: buffer, matched: bufferMatch })

  return (
    <>
      {parts.map((part, index) =>
        part.matched ? (
          <span
            key={index}
            className="rounded-[2px] bg-[var(--ed-bracket-bg)] ring-1 ring-inset ring-[var(--ed-bracket-ring)]"
            style={{ color: 'var(--ed-bracket-text)' }}
          >
            {part.text}
          </span>
        ) : (
          <span key={index} style={{ color: TOKEN_COLORS[segment.type] }}>
            {part.text}
          </span>
        ),
      )}
    </>
  )
}
