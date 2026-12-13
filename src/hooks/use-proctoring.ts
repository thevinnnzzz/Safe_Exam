import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { EVENT_POINTS, riskLevel } from '@/lib/risk'
import type { RiskLevel } from '@/lib/types'
import { studentApi } from '@/api/supabase-api'

export const IDLE_TIMEOUT_MS = 3 * 60 * 1000

/** Minimal shape for the legacy WebKit fullscreen API (older iPadOS). */
interface WebkitDocumentElement extends HTMLElement {
  webkitRequestFullscreen?: () => void | Promise<void>
}

interface WebkitDocument extends Document {
  webkitFullscreenElement?: Element | null
}

/**
 * Whether this browser can put an arbitrary page element into fullscreen.
 * iPhone Safari / all iOS browsers (WKWebView) expose neither the standard
 * nor the WebKit API for page elements, so this returns false there.
 */
export function isFullscreenSupported(): boolean {
  if (typeof document === 'undefined') return false
  const el = document.documentElement as WebkitDocumentElement
  return (
    typeof el.requestFullscreen === 'function' || typeof el.webkitRequestFullscreen === 'function'
  )
}

function isCurrentlyFullscreen(): boolean {
  const doc = document as WebkitDocument
  return Boolean(doc.fullscreenElement ?? doc.webkitFullscreenElement)
}

export interface RiskCounts {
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
}

interface PendingEvent {
  event_type: string
  meta: Record<string, unknown>
}

interface UseProctoringOptions {
  enabled: boolean
  onViolation?: (eventType: string) => void
  /** Current question, so each recorded violation can carry its number. */
  contextRef?: React.RefObject<{ index: number; questionId?: string } | null>
}

const initialCounts: RiskCounts = {
  tab_switches: 0,
  fullscreen_exits: 0,
  copy_attempts: 0,
  paste_attempts: 0,
  cut_attempts: 0,
  devtools_attempts: 0,
  refresh_attempts: 0,
  navigate_attempts: 0,
  find_attempts: 0,
  print_attempts: 0,
  save_attempts: 0,
  zoom_attempts: 0,
  new_tab_attempts: 0,
  idle_events: 0,
  idle_seconds: 0,
}

export function useProctoring(studentExamId: string | null, { enabled, onViolation, contextRef }: UseProctoringOptions) {
  const queueRef = useRef<PendingEvent[]>([])
  const flushingRef = useRef(false)
  const lastActivityRef = useRef(Date.now())
  const countsRef = useRef<RiskCounts>({ ...initialCounts })
  const fullscreenRef = useRef(false)
  const onViolationRef = useRef(onViolation)
  onViolationRef.current = onViolation

  const [risk, setRisk] = useState(0)
  const [counts, setCounts] = useState<RiskCounts>({ ...initialCounts })
  const [lastEvent, setLastEvent] = useState<string | null>(null)
  const [isFullscreen, setIsFullscreen] = useState(() =>
    typeof document === 'undefined' ? false : isCurrentlyFullscreen(),
  )
  const fullscreenSupported = useMemo(
    () => (typeof document === 'undefined' ? false : isFullscreenSupported()),
    [],
  )

  const queueKey = `safe_exam.pending_events.${studentExamId}`

  // Restore any queued events from a previous session (e.g. hard refresh).
  useEffect(() => {
    if (!studentExamId || !enabled) return
    try {
      const raw = localStorage.getItem(queueKey)
      if (raw) {
        const parsed = JSON.parse(raw) as PendingEvent[]
        if (Array.isArray(parsed)) queueRef.current = parsed
      }
    } catch {
      queueRef.current = []
    }
  }, [queueKey, enabled, studentExamId])

  const persistQueue = useCallback(() => {
    try {
      localStorage.setItem(queueKey, JSON.stringify(queueRef.current))
    } catch {
      /* storage unavailable */
    }
  }, [queueKey])

  const flush = useCallback(async () => {
    if (!studentExamId || flushingRef.current || queueRef.current.length === 0) return
    flushingRef.current = true
    const batch = queueRef.current.splice(0)
    persistQueue()

    for (const event of batch) {
      try {
        await studentApi.logEvent(studentExamId, event.event_type, event.meta)
      } catch {
        queueRef.current.unshift(event)
        break
      }
    }
    persistQueue()
    flushingRef.current = false
    if (queueRef.current.length > 0) {
      window.setTimeout(() => void flush(), 3000)
    }
  }, [studentExamId, persistQueue])

  const record = useCallback(
    (eventType: string, meta: Record<string, unknown> = {}) => {
      if (!enabled || !studentExamId) return

      const points = EVENT_POINTS[eventType as keyof typeof EVENT_POINTS] ?? 0
      const ctx = contextRef?.current
      const enrichedMeta: Record<string, unknown> = { ...meta }
      if (ctx) {
        if (typeof ctx.index === 'number') enrichedMeta.question_index = ctx.index
        if (ctx.questionId) enrichedMeta.question_id = ctx.questionId
      }
      if (eventType in countsRef.current) {
        countsRef.current = { ...countsRef.current, [eventType]: countsRef.current[eventType as keyof RiskCounts] + 1 }
        if (eventType === 'idle') {
          countsRef.current.idle_seconds += Math.max(0, Number(meta.seconds ?? 0))
        }
      }

      setCounts({ ...countsRef.current })
      setRisk((prev) => prev + points)
      setLastEvent(eventType)

      queueRef.current.push({ event_type: eventType, meta: enrichedMeta })
      persistQueue()
      void flush()

      if (onViolationRef.current) onViolationRef.current(eventType)
    },
    [enabled, studentExamId, flush, persistQueue],
  )

  // Idle detection — bumps on any interaction, fires after 3 minutes of none.
  useEffect(() => {
    if (!enabled) return

    const bump = () => {
      lastActivityRef.current = Date.now()
    }
    const events = ['mousemove', 'keydown', 'mousedown', 'touchstart', 'wheel']
    for (const event of events) window.addEventListener(event, bump)

    const idleTimer = window.setInterval(() => {
      const idleFor = Date.now() - lastActivityRef.current
      if (idleFor >= IDLE_TIMEOUT_MS) {
        record('idle', { seconds: Math.floor(idleFor / 1000) })
        lastActivityRef.current = Date.now()
      }
    }, 30000)

    return () => {
      for (const event of events) window.removeEventListener(event, bump)
      window.clearInterval(idleTimer)
    }
  }, [enabled, record])

  // Blocking + detection of cut/right-click/devtools.
  // Copy and paste are allowed during an exam: they are neither blocked nor
  // recorded, so they never count as a violation.
  useEffect(() => {
    if (!enabled) return

    const block = (event: Event) => {
      event.preventDefault()
      event.stopPropagation()
    }

    const onCut = (e: ClipboardEvent) => {
      block(e)
      record('cut_attempt')
    }
    const onContextMenu = (e: MouseEvent) => {
      block(e)
      record('right_click')
    }
    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase()
      const target = e.target as HTMLElement | null
      const inField = !!target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))

      const isDevtoolsShortcut =
        key === 'f12' ||
        (e.ctrlKey && e.shiftKey && ['i', 'j', 'c'].includes(key)) ||
        (e.ctrlKey && ['u'].includes(key))
      const isCut = e.ctrlKey && !e.shiftKey && !e.altKey && key === 'x'
      const isRefresh = key === 'f5' || (e.ctrlKey && !e.altKey && key === 'r')
      const isBackForward = (e.altKey && (key === 'arrowleft' || key === 'arrowright')) || (!inField && key === 'backspace')
      const isFind = e.ctrlKey && !e.shiftKey && !e.altKey && key === 'f'
      const isPrint = e.ctrlKey && !e.shiftKey && !e.altKey && key === 'p'
      const isSave = e.ctrlKey && !e.shiftKey && !e.altKey && key === 's'
      const isZoom = e.ctrlKey && ['=', '+', '-', '0'].includes(key)
      const isNewTab = e.ctrlKey && ['t', 'n', 'w'].includes(key)

      // Remaining non-alphabet keys. Function keys and the keys listed in the
      // recommended restrictions are cancelled here; keys the browser reserves
      // for its own UI (Ctrl+W / Ctrl+T / Ctrl+N, Ctrl+Tab) or the OS owns
      // (Alt+Tab, Alt+F4, Windows+D, Windows+Tab) cannot be cancelled by a web
      // page — they are counted if the keydown reaches us and otherwise caught
      // by the window blur / tab switch / fullscreen monitors.
      const isHelpKey = key === 'f1'
      const isRenameKey = key === 'f2'
      const isAddressBarKey = key === 'f6'
      const isFullscreenKey = key === 'f11'
      const isPrintScreenKey = key === 'printscreen' || e.code === 'PrintScreen'
      const isInsertKey = key === 'insert' && !e.ctrlKey && !e.shiftKey && !e.altKey
      const isTabSwitch = e.ctrlKey && key === 'tab'
      const isJumpKey = !inField && (key === 'home' || key === 'end')

      if (isDevtoolsShortcut) {
        e.preventDefault()
        record('devtools')
      } else if (isCut) {
        e.preventDefault()
        record('cut_attempt')
      } else if (isRefresh) {
        e.preventDefault()
        record('refresh_attempt', { keys: e.ctrlKey ? 'Ctrl+R' : 'F5' })
      } else if (isBackForward) {
        e.preventDefault()
        record('navigate_attempt', { keys: e.altKey ? (key === 'arrowleft' ? 'Alt+Left' : 'Alt+Right') : 'Backspace' })
      } else if (isFind) {
        e.preventDefault()
        record('find_attempt', { keys: 'Ctrl+F' })
      } else if (isPrint) {
        e.preventDefault()
        record('print_attempt', { keys: 'Ctrl+P' })
      } else if (isSave) {
        e.preventDefault()
        record('save_attempt', { keys: 'Ctrl+S' })
      } else if (isZoom) {
        e.preventDefault()
        record('zoom_attempt', { keys: `Ctrl+${key === '=' || key === '+' ? '+' : key}` })
      } else if (isNewTab) {
        e.preventDefault()
        record('new_tab', { keys: `Ctrl+${key === 'w' ? 'W' : key.toUpperCase()}` })
      } else if (isTabSwitch) {
        e.preventDefault()
        record('tab_switch', { keys: 'Ctrl+Tab', blocked: true })
      } else if (isHelpKey || isRenameKey || isAddressBarKey) {
        e.preventDefault()
        record('warning', { keys: key.toUpperCase(), blocked: true })
      } else if (isFullscreenKey) {
        // Browsers ignore this in practice; the fullscreenchange listener logs
        // the exit either way.
        e.preventDefault()
      } else if (isPrintScreenKey) {
        e.preventDefault()
        record('warning', { keys: 'Print Screen', blocked: true })
      } else if (isInsertKey) {
        e.preventDefault()
        record('warning', { keys: 'Insert', blocked: true })
      } else if (isJumpKey) {
        e.preventDefault()
      }
    }

    document.addEventListener('cut', onCut, true)
    document.addEventListener('contextmenu', onContextMenu, true)
    document.addEventListener('keydown', onKeyDown, true)

    return () => {
      document.removeEventListener('cut', onCut, true)
      document.removeEventListener('contextmenu', onContextMenu, true)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [enabled, record])

  // Tab switching.
  useEffect(() => {
    if (!enabled) return
    const onVisibility = () => {
      if (document.hidden) record('tab_switch', { at: new Date().toISOString() })
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [enabled, record])

  // Window blur.
  useEffect(() => {
    if (!enabled) return
    const onBlur = () => record('window_blur')
    const onFocus = () => {
      lastActivityRef.current = Date.now()
    }
    window.addEventListener('blur', onBlur)
    window.addEventListener('focus', onFocus)
    return () => {
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('focus', onFocus)
    }
  }, [enabled, record])

  // How long the student stays away from fullscreen. The exit event is sent at
  // once so it is never lost; when the student gets back, the measured time is
  // attached to that same event.
  const exitAtRef = useRef<string | null>(null)

  const recordReturnToFullscreen = useCallback(
    (exitAt: string) => {
      if (!studentExamId) return
      const seconds = Math.max(0, Math.round((Date.now() - new Date(exitAt).getTime()) / 1000))
      // Still waiting in the offline queue: attach the time there so it goes
      // out together with the event.
      const queued = queueRef.current.find(
        (event) =>
          event.event_type === 'fullscreen_exit' &&
          (event.meta as { at?: string } | undefined)?.at === exitAt,
      )
      if (queued) {
        queued.meta = { ...queued.meta, returned_after_seconds: seconds }
        persistQueue()
        return
      }
      // Already saved: update the stored event.
      void studentApi.fullscreenReturn(studentExamId, exitAt, seconds).catch(() => {})
    },
    [studentExamId, persistQueue],
  )

  // Fullscreen exit (standard + legacy WebKit for older iPadOS).
  useEffect(() => {
    if (!enabled) return
    fullscreenRef.current = isCurrentlyFullscreen()
    setIsFullscreen(fullscreenRef.current)
    const onFullscreenChange = () => {
      const fullscreen = isCurrentlyFullscreen()
      if (fullscreenRef.current && !fullscreen) {
        const at = new Date().toISOString()
        exitAtRef.current = at
        record('fullscreen_exit', { at })
      } else if (!fullscreenRef.current && fullscreen && exitAtRef.current) {
        const at = exitAtRef.current
        exitAtRef.current = null
        recordReturnToFullscreen(at)
      }
      fullscreenRef.current = fullscreen
      setIsFullscreen(fullscreen)
    }
    document.addEventListener('fullscreenchange', onFullscreenChange)
    document.addEventListener('webkitfullscreenchange', onFullscreenChange as EventListener)
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange)
      document.removeEventListener('webkitfullscreenchange', onFullscreenChange as EventListener)
      exitAtRef.current = null
    }
  }, [enabled, record, recordReturnToFullscreen])

  const requestFullscreen = useCallback(() => {
    if (isCurrentlyFullscreen()) return
    const el = document.documentElement as WebkitDocumentElement
    const request =
      document.documentElement.requestFullscreen?.bind(document.documentElement) ??
      el.webkitRequestFullscreen?.bind(el)
    if (typeof request !== 'function') {
      record('warning', { message: 'Fullscreen API unavailable' })
      return
    }
    Promise.resolve()
      .then(() => request())
      .catch(() => {
        record('warning', { message: 'Fullscreen request blocked' })
      })
  }, [record])

  const flushAndExit = useCallback(() => {
    void flush()
  }, [flush])

  return useMemo(
    () => ({
      risk,
      counts,
      level: riskLevel(risk) as RiskLevel,
      lastEvent,
      record,
      flush: flushAndExit,
      requestFullscreen,
      fullscreenSupported,
      isFullscreen,
    }),
    [risk, counts, lastEvent, record, flushAndExit, requestFullscreen, fullscreenSupported, isFullscreen],
  )
}
