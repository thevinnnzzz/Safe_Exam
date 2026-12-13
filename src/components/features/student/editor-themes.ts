import { useState } from 'react'

/**
 * Editor-only color themes for the programming exam workspace.
 * Each theme maps to CSS custom properties that the three programming panels
 * and the code editor read. Nothing outside the programming workspace uses
 * these variables, so the rest of SAFE EXAM keeps its normal look.
 */
export interface EditorTheme {
  id: string
  label: string
  dark: boolean
  /** Translucent panels with backdrop blur and an ambient backdrop. */
  glass?: boolean
  vars: Record<string, string>
}

const STORAGE_KEY = 'safe-exam.editor-theme'

interface Palette {
  left: string
  editor: string
  /** Middle panel surface; falls back to the editor color. */
  panelMid?: string
  right: string
  surface: string
  surface2: string
  border: string
  soft: string
  text: string
  text2: string
  muted: string
  subtle: string
  accent: string
  accentHover: string
  /** Solid shade for filled buttons; falls back to the accent. */
  accentStrong?: string
  accentStrongHover?: string
  chip: string
  ln: string
  lnActive: string
  activeLine: string
  selection: string
  caret: string
  status: string
  statusText: string
  plain: string
  keyword: string
  type: string
  function: string
  variable: string
  string: string
  number: string
  comment: string
  operator: string
  bracket: string
  bracketText: string
  bracketBg: string
  bracketRing: string
  passText: string
  passBorder: string
  passBg: string
  failText: string
  failBorder: string
  failBg: string
  warnText: string
  warnBorder: string
  warnBg: string
}

function make(p: Palette): Record<string, string> {
  return {
    '--ed-left': p.left,
    '--ed-editor': p.editor,
    '--ed-editor-panel': p.panelMid ?? p.editor,
    '--ed-right': p.right,
    '--ed-surface': p.surface,
    '--ed-surface-2': p.surface2,
    '--ed-border': p.border,
    '--ed-border-soft': p.soft,
    '--ed-text': p.text,
    '--ed-text-2': p.text2,
    '--ed-muted': p.muted,
    '--ed-subtle': p.subtle,
    '--ed-accent': p.accent,
    '--ed-accent-hover': p.accentHover,
    '--ed-accent-strong': p.accentStrong ?? p.accent,
    '--ed-accent-strong-hover': p.accentStrongHover ?? p.accentHover,
    '--ed-chip': p.chip,
    '--ed-ln': p.ln,
    '--ed-ln-active': p.lnActive,
    '--ed-active-line': p.activeLine,
    '--ed-selection': p.selection,
    '--ed-caret': p.caret,
    '--ed-status': p.status,
    '--ed-status-text': p.statusText,
    '--tok-plain': p.plain,
    '--tok-keyword': p.keyword,
    '--tok-type': p.type,
    '--tok-function': p.function,
    '--tok-variable': p.variable,
    '--tok-string': p.string,
    '--tok-number': p.number,
    '--tok-comment': p.comment,
    '--tok-operator': p.operator,
    '--tok-bracket': p.bracket,
    '--ed-bracket-text': p.bracketText,
    '--ed-bracket-bg': p.bracketBg,
    '--ed-bracket-ring': p.bracketRing,
    '--ed-pass-text': p.passText,
    '--ed-pass-border': p.passBorder,
    '--ed-pass-bg': p.passBg,
    '--ed-fail-text': p.failText,
    '--ed-fail-border': p.failBorder,
    '--ed-fail-bg': p.failBg,
    '--ed-warn-text': p.warnText,
    '--ed-warn-border': p.warnBorder,
    '--ed-warn-bg': p.warnBg,
  }
}

export const EDITOR_THEMES: EditorTheme[] = [
  {
    id: 'one-dark-pro',
    label: 'One Dark Pro',
    dark: true,
    vars: make({
      left: '#21252B',
      editor: '#282C34',
      right: '#21252B',
      surface: '#21252B',
      surface2: '#2C313A',
      border: '#3B4048',
      soft: '#353B45',
      text: '#E6E9EF',
      text2: '#C8CDD6',
      muted: '#9DA5B4',
      subtle: '#7F8794',
      accent: '#4D78CC',
      accentHover: '#5B8AD9',
      chip: '#3A4048',
      ln: '#5C6370',
      lnActive: '#ABB2BF',
      activeLine: 'rgba(255, 255, 255, 0.04)',
      selection: 'rgba(90, 139, 214, 0.25)',
      caret: '#528BFF',
      status: '#21252B',
      statusText: '#9DA5B4',
      plain: '#ABB2BF',
      keyword: '#C678DD',
      type: '#E5C07B',
      function: '#61AFEF',
      variable: '#E06C75',
      string: '#98C379',
      number: '#D19A66',
      comment: '#7F848E',
      operator: '#56B6C2',
      bracket: '#ABB2BF',
      bracketText: '#E5C07B',
      bracketBg: 'rgba(97, 175, 239, 0.18)',
      bracketRing: 'rgba(97, 175, 239, 0.5)',
      passText: '#98C379',
      passBorder: 'rgba(152, 195, 121, 0.4)',
      passBg: 'rgba(152, 195, 121, 0.12)',
      failText: '#E06C75',
      failBorder: 'rgba(224, 108, 117, 0.4)',
      failBg: 'rgba(224, 108, 117, 0.12)',
      warnText: '#E5C07B',
      warnBorder: 'rgba(229, 192, 123, 0.35)',
      warnBg: 'rgba(229, 192, 123, 0.1)',
    }),
  },
  {
    id: 'vs-dark-plus',
    label: 'VS Code Dark+',
    dark: true,
    vars: make({
      left: '#1E1E1E',
      editor: '#1E1E1E',
      right: '#252526',
      surface: '#252526',
      surface2: '#2D2D2D',
      border: '#2B2B2B',
      soft: '#333333',
      text: '#FFFFFF',
      text2: '#D4D4D4',
      muted: '#9D9D9D',
      subtle: '#858585',
      accent: '#0E639C',
      accentHover: '#1177BB',
      chip: '#3C3C3C',
      ln: '#858585',
      lnActive: '#C6C6C6',
      activeLine: 'rgba(255, 255, 255, 0.045)',
      selection: 'rgba(38, 79, 120, 0.3)',
      caret: '#E6E6E6',
      status: '#007ACC',
      statusText: '#FFFFFF',
      plain: '#D4D4D4',
      keyword: '#C586C0',
      type: '#4EC9B0',
      function: '#DCDCAA',
      variable: '#9CDCFE',
      string: '#CE9178',
      number: '#B5CEA8',
      comment: '#6A9955',
      operator: '#D4D4D4',
      bracket: '#D4D4D4',
      bracketText: '#FFD700',
      bracketBg: 'rgba(255, 255, 255, 0.1)',
      bracketRing: 'rgba(255, 255, 255, 0.4)',
      passText: '#6EE7B7',
      passBorder: 'rgba(16, 185, 129, 0.4)',
      passBg: 'rgba(16, 185, 129, 0.1)',
      failText: '#FDA4AF',
      failBorder: 'rgba(244, 63, 94, 0.4)',
      failBg: 'rgba(244, 63, 94, 0.1)',
      warnText: '#FCD34D',
      warnBorder: 'rgba(245, 158, 11, 0.35)',
      warnBg: 'rgba(245, 158, 11, 0.1)',
    }),
  },
  {
    id: 'dracula',
    label: 'Dracula',
    dark: true,
    vars: make({
      left: '#282A36',
      editor: '#282A36',
      right: '#21222C',
      surface: '#21222C',
      surface2: '#2B2D3A',
      border: '#44475A',
      soft: '#383A4A',
      text: '#F8F8F2',
      text2: '#E7E9F3',
      muted: '#A9ADCB',
      subtle: '#7C81A8',
      accent: '#BD93F9',
      accentHover: '#CBA9FF',
      chip: '#44475A',
      ln: '#6272A4',
      lnActive: '#F8F8F2',
      activeLine: 'rgba(255, 255, 255, 0.05)',
      selection: 'rgba(68, 71, 90, 0.3)',
      caret: '#F8F8F2',
      status: '#21222C',
      statusText: '#BD93F9',
      plain: '#F8F8F2',
      keyword: '#FF79C6',
      type: '#8BE9FD',
      function: '#50FA7B',
      variable: '#F8F8F2',
      string: '#F1FA8C',
      number: '#BD93F9',
      comment: '#6272A4',
      operator: '#FF79C6',
      bracket: '#F8F8F2',
      bracketText: '#FFB86C',
      bracketBg: 'rgba(189, 147, 249, 0.22)',
      bracketRing: 'rgba(189, 147, 249, 0.55)',
      passText: '#50FA7B',
      passBorder: 'rgba(80, 250, 123, 0.4)',
      passBg: 'rgba(80, 250, 123, 0.1)',
      failText: '#FF5555',
      failBorder: 'rgba(255, 85, 85, 0.4)',
      failBg: 'rgba(255, 85, 85, 0.1)',
      warnText: '#FFB86C',
      warnBorder: 'rgba(255, 184, 108, 0.35)',
      warnBg: 'rgba(255, 184, 108, 0.1)',
    }),
  },
  {
    id: 'github-dark-dimmed',
    label: 'GitHub Dark Dimmed',
    dark: true,
    vars: make({
      left: '#22272E',
      editor: '#1C2128',
      right: '#22272E',
      surface: '#22272E',
      surface2: '#2D333B',
      border: '#373E47',
      soft: '#2D333B',
      text: '#CDD9E5',
      text2: '#ADBAC7',
      muted: '#909DAB',
      subtle: '#768390',
      accent: '#539BF5',
      accentHover: '#6CB6FF',
      chip: '#373E47',
      ln: '#636E7B',
      lnActive: '#ADBAC7',
      activeLine: 'rgba(255, 255, 255, 0.04)',
      selection: 'rgba(83, 155, 245, 0.22)',
      caret: '#539BF5',
      status: '#22272E',
      statusText: '#768390',
      plain: '#ADBAC7',
      keyword: '#F47067',
      type: '#6CB6FF',
      function: '#DCBDFB',
      variable: '#ADBAC7',
      string: '#96D0FF',
      number: '#6CB6FF',
      comment: '#768390',
      operator: '#ADBAC7',
      bracket: '#ADBAC7',
      bracketText: '#F69D50',
      bracketBg: 'rgba(83, 155, 245, 0.18)',
      bracketRing: 'rgba(83, 155, 245, 0.5)',
      passText: '#57AB5A',
      passBorder: 'rgba(87, 171, 90, 0.45)',
      passBg: 'rgba(87, 171, 90, 0.12)',
      failText: '#E5534B',
      failBorder: 'rgba(229, 83, 75, 0.45)',
      failBg: 'rgba(229, 83, 75, 0.12)',
      warnText: '#C69026',
      warnBorder: 'rgba(198, 144, 38, 0.4)',
      warnBg: 'rgba(198, 144, 38, 0.12)',
    }),
  },
  {
    id: 'midnight-blue',
    label: 'Midnight Blue',
    dark: true,
    vars: make({
      left: '#101B2D',
      editor: '#0B1424',
      right: '#101B2D',
      surface: '#0F1A2B',
      surface2: '#16233A',
      border: '#1E2D45',
      soft: '#1A2740',
      text: '#E2EAF8',
      text2: '#B9C6DC',
      muted: '#8797B0',
      subtle: '#66788F',
      accent: '#3B82F6',
      accentHover: '#60A5FA',
      chip: '#1B2A44',
      ln: '#4C5F7A',
      lnActive: '#C7D5EA',
      activeLine: 'rgba(96, 165, 250, 0.07)',
      selection: 'rgba(59, 130, 246, 0.22)',
      caret: '#60A5FA',
      status: '#0B1424',
      statusText: '#7F94B3',
      plain: '#C9D6EA',
      keyword: '#C792EA',
      type: '#82AAFF',
      function: '#FFCB6B',
      variable: '#C9D6EA',
      string: '#C3E88D',
      number: '#F78C6C',
      comment: '#5A6E8C',
      operator: '#89DDFF',
      bracket: '#C9D6EA',
      bracketText: '#FFCB6B',
      bracketBg: 'rgba(96, 165, 250, 0.18)',
      bracketRing: 'rgba(96, 165, 250, 0.5)',
      passText: '#7EE787',
      passBorder: 'rgba(126, 231, 135, 0.4)',
      passBg: 'rgba(126, 231, 135, 0.1)',
      failText: '#FF7B72',
      failBorder: 'rgba(255, 123, 114, 0.4)',
      failBg: 'rgba(255, 123, 114, 0.1)',
      warnText: '#E3B341',
      warnBorder: 'rgba(227, 179, 65, 0.35)',
      warnBg: 'rgba(227, 179, 65, 0.1)',
    }),
  },
  {
    id: 'emerald-night',
    label: 'Emerald Night',
    dark: true,
    vars: make({
      left: '#172521',
      editor: '#101D19',
      right: '#172521',
      surface: '#16231F',
      surface2: '#1D2F29',
      border: '#253B33',
      soft: '#1F332C',
      text: '#E4F2EC',
      text2: '#BFD6CC',
      muted: '#8AA79C',
      subtle: '#6B877C',
      accent: '#26A17B',
      accentHover: '#34C79A',
      chip: '#1E332C',
      ln: '#4E6E62',
      lnActive: '#C3DCD2',
      activeLine: 'rgba(52, 199, 154, 0.06)',
      selection: 'rgba(38, 161, 123, 0.22)',
      caret: '#34C79A',
      status: '#101D19',
      statusText: '#7FA596',
      plain: '#C6DBD3',
      keyword: '#5FD4B0',
      type: '#7EE7C7',
      function: '#E5C07B',
      variable: '#C6DBD3',
      string: '#C3E88D',
      number: '#F0A868',
      comment: '#5F7E73',
      operator: '#89DDFF',
      bracket: '#C6DBD3',
      bracketText: '#E5C07B',
      bracketBg: 'rgba(52, 199, 154, 0.18)',
      bracketRing: 'rgba(52, 199, 154, 0.5)',
      passText: '#6EE7B7',
      passBorder: 'rgba(110, 231, 183, 0.4)',
      passBg: 'rgba(110, 231, 183, 0.1)',
      failText: '#FF8A8A',
      failBorder: 'rgba(255, 138, 138, 0.4)',
      failBg: 'rgba(255, 138, 138, 0.1)',
      warnText: '#F5C97B',
      warnBorder: 'rgba(245, 201, 123, 0.35)',
      warnBg: 'rgba(245, 201, 123, 0.1)',
    }),
  },
  {
    id: 'nord',
    label: 'Nord',
    dark: true,
    vars: make({
      left: '#2E3440',
      editor: '#2E3440',
      right: '#272D38',
      surface: '#272D38',
      surface2: '#3B4252',
      border: '#434C5E',
      soft: '#3B4252',
      text: '#ECEFF4',
      text2: '#D8DEE9',
      muted: '#9AA5B8',
      subtle: '#7B8699',
      accent: '#5E81AC',
      accentHover: '#81A1C1',
      chip: '#434C5E',
      ln: '#616E88',
      lnActive: '#D8DEE9',
      activeLine: 'rgba(255, 255, 255, 0.04)',
      selection: 'rgba(94, 129, 172, 0.25)',
      caret: '#88C0D0',
      status: '#272D38',
      statusText: '#9AA5B8',
      plain: '#D8DEE9',
      keyword: '#81A1C1',
      type: '#8FBCBB',
      function: '#88C0D0',
      variable: '#D8DEE9',
      string: '#A3BE8C',
      number: '#B48EAD',
      comment: '#616E88',
      operator: '#81A1C1',
      bracket: '#D8DEE9',
      bracketText: '#EBCB8B',
      bracketBg: 'rgba(136, 192, 208, 0.18)',
      bracketRing: 'rgba(136, 192, 208, 0.5)',
      passText: '#A3BE8C',
      passBorder: 'rgba(163, 190, 140, 0.45)',
      passBg: 'rgba(163, 190, 140, 0.12)',
      failText: '#BF616A',
      failBorder: 'rgba(191, 97, 106, 0.5)',
      failBg: 'rgba(191, 97, 106, 0.14)',
      warnText: '#EBCB8B',
      warnBorder: 'rgba(235, 203, 139, 0.4)',
      warnBg: 'rgba(235, 203, 139, 0.12)',
    }),
  },
  {
    id: 'light-professional',
    label: 'Light Professional',
    dark: false,
    vars: make({
      left: '#F8FAFC',
      editor: '#FFFFFF',
      right: '#F1F5F9',
      surface: '#F1F5F9',
      surface2: '#FFFFFF',
      border: '#E2E8F0',
      soft: '#E2E8F0',
      text: '#0F172A',
      text2: '#1E293B',
      muted: '#64748B',
      subtle: '#94A3B8',
      accent: '#2563EB',
      accentHover: '#1D4ED8',
      chip: '#E2E8F0',
      ln: '#94A3B8',
      lnActive: '#334155',
      activeLine: 'rgba(37, 99, 235, 0.06)',
      selection: 'rgba(37, 99, 235, 0.16)',
      caret: '#1E293B',
      status: '#2563EB',
      statusText: '#FFFFFF',
      plain: '#1E293B',
      keyword: '#AF00DB',
      type: '#267F99',
      function: '#795E26',
      variable: '#001080',
      string: '#A31515',
      number: '#098658',
      comment: '#008000',
      operator: '#383A42',
      bracket: '#1E293B',
      bracketText: '#B45309',
      bracketBg: 'rgba(250, 204, 21, 0.3)',
      bracketRing: 'rgba(217, 119, 6, 0.6)',
      passText: '#15803D',
      passBorder: 'rgba(22, 163, 74, 0.4)',
      passBg: 'rgba(22, 163, 74, 0.08)',
      failText: '#B91C1C',
      failBorder: 'rgba(185, 28, 28, 0.4)',
      failBg: 'rgba(185, 28, 28, 0.08)',
      warnText: '#B45309',
      warnBorder: 'rgba(180, 83, 9, 0.4)',
      warnBg: 'rgba(180, 83, 9, 0.1)',
    }),
  },
  {
    id: 'glassmorphism-dark',
    label: 'Glassmorphism Dark',
    dark: true,
    glass: true,
    vars: make({
      left: 'rgba(30, 41, 59, 0.65)',
      editor: 'rgba(15, 23, 42, 0.92)',
      panelMid: 'rgba(15, 23, 42, 0.78)',
      right: 'rgba(30, 41, 59, 0.65)',
      surface: 'rgba(15, 23, 42, 0.55)',
      surface2: 'rgba(30, 41, 59, 0.55)',
      border: 'rgba(255, 255, 255, 0.12)',
      soft: 'rgba(255, 255, 255, 0.08)',
      text: '#F1F5F9',
      text2: '#E2E8F0',
      muted: '#94A3B8',
      subtle: '#7C8BA1',
      accent: '#60A5FA',
      accentHover: '#93C5FD',
      accentStrong: '#2563EB',
      accentStrongHover: '#3B82F6',
      chip: 'rgba(148, 163, 184, 0.18)',
      ln: 'rgba(148, 163, 184, 0.7)',
      lnActive: '#CBD5E1',
      activeLine: 'rgba(96, 165, 250, 0.08)',
      selection: 'rgba(96, 165, 250, 0.22)',
      caret: '#60A5FA',
      status: 'rgba(15, 23, 42, 0.88)',
      statusText: '#94A3B8',
      plain: '#E2E8F0',
      keyword: '#A78BFA',
      type: '#60A5FA',
      function: '#93C5FD',
      variable: '#E2E8F0',
      string: '#86EFAC',
      number: '#FCD34D',
      comment: '#64748B',
      operator: '#94A3B8',
      bracket: '#CBD5E1',
      bracketText: '#FBBF24',
      bracketBg: 'rgba(96, 165, 250, 0.2)',
      bracketRing: 'rgba(96, 165, 250, 0.55)',
      passText: '#4ADE80',
      passBorder: 'rgba(34, 197, 94, 0.45)',
      passBg: 'rgba(34, 197, 94, 0.12)',
      failText: '#F87171',
      failBorder: 'rgba(248, 113, 113, 0.45)',
      failBg: 'rgba(248, 113, 113, 0.12)',
      warnText: '#FBBF24',
      warnBorder: 'rgba(251, 191, 36, 0.4)',
      warnBg: 'rgba(251, 191, 36, 0.12)',
    }),
  },
]

export const DEFAULT_EDITOR_THEME = EDITOR_THEMES[0].id

export function getEditorTheme(id: string): EditorTheme {
  return EDITOR_THEMES.find((theme) => theme.id === id) ?? EDITOR_THEMES[0]
}

function readStoredTheme(): string {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored && EDITOR_THEMES.some((theme) => theme.id === stored)) return stored
  } catch {
    // localStorage can be blocked; fall back to the default theme.
  }
  return DEFAULT_EDITOR_THEME
}

/** Theme id plus a setter that also remembers the choice in this browser. */
export function useEditorTheme() {
  const [themeId, setThemeId] = useState(readStoredTheme)
  const setTheme = (id: string) => {
    setThemeId(id)
    try {
      localStorage.setItem(STORAGE_KEY, id)
    } catch {
      // Not being able to remember the choice is not fatal.
    }
  }
  return [themeId, setTheme] as const
}
