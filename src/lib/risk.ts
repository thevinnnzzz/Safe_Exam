import type { ActivityEventType, RiskLevel, RiskScore } from '@/lib/types'
import { formatAwayTime } from '@/lib/utils'

/** Risk points assigned per activity event type. */
export const EVENT_POINTS: Record<ActivityEventType, number> = {
  tab_switch: 10,
  window_blur: 5,
  fullscreen_exit: 15,
  copy_attempt: 20,
  paste_attempt: 20,
  cut_attempt: 15,
  right_click: 5,
  selection_attempt: 5,
  devtools: 25,
  refresh_attempt: 15,
  navigate_attempt: 10,
  find_attempt: 10,
  print_attempt: 15,
  save_attempt: 15,
  zoom_attempt: 5,
  new_tab: 10,
  idle: 10,
  started: 0,
  submitted: 0,
  time_up: 0,
  warning: 5,
}

export const EVENT_LABELS: Record<ActivityEventType, string> = {
  tab_switch: 'Tab switch',
  window_blur: 'Window blur',
  fullscreen_exit: 'Fullscreen exit',
  copy_attempt: 'Copy attempt',
  paste_attempt: 'Paste attempt',
  cut_attempt: 'Cut attempt',
  right_click: 'Right-click',
  selection_attempt: 'Text selection',
  devtools: 'DevTools shortcut',
  refresh_attempt: 'Refresh attempt',
  navigate_attempt: 'Back/forward nav',
  find_attempt: 'Find on page',
  print_attempt: 'Print shortcut',
  save_attempt: 'Save page',
  zoom_attempt: 'Zoom shortcut',
  new_tab: 'New tab/window',
  idle: 'Idle (3 min)',
  started: 'Started',
  submitted: 'Submitted',
  time_up: 'Time expired',
  warning: 'Warning',
}

/** How long the student stayed out of fullscreen, as "back after 42s". */
export function fullscreenAwayLabel(meta: Record<string, unknown> | null | undefined): string | null {
  const raw = meta?.returned_after_seconds
  if (raw === null || raw === undefined) return null
  const seconds = Number(raw)
  if (!Number.isFinite(seconds) || seconds < 0) return null
  return `back after ${formatAwayTime(seconds)}`
}

export function riskLevel(points: number): RiskLevel {
  if (points >= 80) return 'high'
  if (points >= 40) return 'medium'
  return 'low'
}

export const RISK_THRESHOLDS = { medium: 40, high: 80 } as const

export interface RiskBreakdown {
  total: number
  level: RiskLevel
  counts: Record<Exclude<ActivityEventType, 'started' | 'submitted' | 'time_up'>, number>
  idleSeconds: number
}

export interface RiskCountItem {
  /** Event type, or 'idle_time' for the idle-duration row. */
  key: string
  label: string
  value: number | string
}

/** One row per event type that happened, with an idle-time row. */
export function riskCountItems(
  breakdown: RiskBreakdown,
  stored?: RiskScore | null,
  exclude: ActivityEventType[] = [],
): RiskCountItem[] {
  const items: RiskCountItem[] = (Object.entries(breakdown.counts) as [ActivityEventType, number][])
    .filter(([type, count]) => count > 0 && !exclude.includes(type))
    .map(([type, count]) => ({ key: type, label: EVENT_LABELS[type], value: count }))

  if (breakdown.idleSeconds > 0) {
    items.push({ key: 'idle_time', label: 'Time idle', value: formatAwayTime(breakdown.idleSeconds) })
  }

  // The event list can be missing (old attempt or failed query): use the
  // stored counters so the breakdown is never empty while risk is recorded.
  if (items.length === 0 && stored) {
    const storedCounts: [ActivityEventType, string, number][] = [
      ['tab_switch', 'Tab switches', stored.tab_switches],
      ['fullscreen_exit', 'Fullscreen exits', stored.fullscreen_exits],
      ['copy_attempt', 'Copy attempts', stored.copy_attempts],
      ['paste_attempt', 'Paste attempts', stored.paste_attempts],
      ['cut_attempt', 'Cut attempts', stored.cut_attempts],
      ['devtools', 'DevTools shortcuts', stored.devtools_attempts],
      ['refresh_attempt', 'Refresh attempts', stored.refresh_attempts],
      ['navigate_attempt', 'Back/forward nav', stored.navigate_attempts],
      ['find_attempt', 'Find on page', stored.find_attempts],
      ['print_attempt', 'Print shortcuts', stored.print_attempts],
      ['save_attempt', 'Save page', stored.save_attempts],
      ['zoom_attempt', 'Zoom shortcuts', stored.zoom_attempts],
      ['new_tab', 'New tab/window', stored.new_tab_attempts],
      ['idle', 'Idle events', stored.idle_events],
    ]
    for (const [type, label, value] of storedCounts) {
      if (value > 0 && !exclude.includes(type)) items.push({ key: type, label, value })
    }
  }

  return items
}

/** Total number of recorded risk events (not risk points). */
export function riskIncidentTotal(
  breakdown: RiskBreakdown,
  stored?: RiskScore | null,
  exclude: ActivityEventType[] = [],
): number {
  const fromEvents = (Object.entries(breakdown.counts) as [ActivityEventType, number][])
    .filter(([type]) => !exclude.includes(type))
    .reduce((sum, [, count]) => sum + count, 0)
  if (fromEvents > 0 || !stored) return fromEvents
  const skippedClipboard = exclude.includes('copy_attempt') ? 0 : stored.copy_attempts
  const skippedPaste = exclude.includes('paste_attempt') ? 0 : stored.paste_attempts
  const skippedCut = exclude.includes('cut_attempt') ? 0 : stored.cut_attempts
  return (
    stored.tab_switches +
    stored.fullscreen_exits +
    skippedClipboard +
    skippedPaste +
    skippedCut +
    stored.devtools_attempts +
    stored.refresh_attempts +
    stored.navigate_attempts +
    stored.find_attempts +
    stored.print_attempts +
    stored.save_attempts +
    stored.zoom_attempts +
    stored.new_tab_attempts +
    stored.idle_events
  )
}

export function computeRisk(events: { event_type: ActivityEventType; risk_points: number; meta?: unknown }[]): RiskBreakdown {
  const counts: RiskBreakdown['counts'] = {
    tab_switch: 0,
    window_blur: 0,
    fullscreen_exit: 0,
    copy_attempt: 0,
    paste_attempt: 0,
    cut_attempt: 0,
    right_click: 0,
    selection_attempt: 0,
    devtools: 0,
    refresh_attempt: 0,
    navigate_attempt: 0,
    find_attempt: 0,
    print_attempt: 0,
    save_attempt: 0,
    zoom_attempt: 0,
    new_tab: 0,
    idle: 0,
    warning: 0,
  }

  let total = 0
  let idleSeconds = 0

  for (const event of events) {
    if (event.event_type in counts) {
      counts[event.event_type as keyof RiskBreakdown['counts']] += 1
    }
    total += event.risk_points
    if (event.event_type === 'idle' && event.meta) {
      const secs = Number((event.meta as { seconds?: number }).seconds ?? 0)
      idleSeconds += secs
    }
  }

  return { total, level: riskLevel(total), counts, idleSeconds }
}
