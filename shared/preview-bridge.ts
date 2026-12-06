export type PreviewNavMode = 'paged' | 'scroll-vertical' | 'scroll-horizontal'

export interface PreviewModeConfig {
  navMode: PreviewNavMode
  wheelAxis: 'horizontal' | 'vertical' | 'both'
  scrollSnap: boolean
  slideGapPx: number
  fitMode: 'fit-width' | 'fit-height' | 'manual'
  zoomFactor: number
  colorScheme: 'follow-app' | 'light' | 'dark' | 'slide-default'
  appThemeKind: 'light' | 'dark'
}

export interface SourceClickPayload {
  slideNo: number
  clickedText: string
  context: string
  occurrenceIndex: number
  kind: 'text' | 'heading' | 'list' | 'code' | 'image' | 'table' | 'component'
  codeLang?: string
  codeText?: string
  codeLineText?: string
  codeLine?: number
  codeBlockIndex?: number
  slideMeta?: { start?: number; filepath?: string; no?: number }
  path?: string
}

export interface PreviewCapabilities {
  ok: boolean
  missing: string[]
  slideCount: number
}
export interface PreviewBridgeStatus {
  mainWorld: boolean
  routes: number
}
export function validateSourceClickPayload(raw: unknown): SourceClickPayload | null {
  if (!raw || typeof raw !== 'object') return null
  const p = raw as Record<string, unknown>
  const integer = (v: unknown, min = 0) => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= 100000
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\0/g, '').slice(0, max) : '')
  if (!integer(p.slideNo, 1)) return null
  const kinds = ['text', 'heading', 'list', 'code', 'image', 'table', 'component']
  if (!kinds.includes(String(p.kind)) || !integer(p.occurrenceIndex)) return null
  const result: SourceClickPayload = {
    slideNo: p.slideNo as number,
    clickedText: text(p.clickedText, 100),
    context: text(p.context, 200),
    kind: p.kind as SourceClickPayload['kind'],
    occurrenceIndex: p.occurrenceIndex as number,
    path: text(p.path, 200)
  }
  for (const key of ['codeLine', 'codeBlockIndex'] as const) if (integer(p[key])) result[key] = p[key] as number
  for (const [key, max] of [
    ['codeLang', 40],
    ['codeText', 200],
    ['codeLineText', 120]
  ] as const)
    if (typeof p[key] === 'string') result[key] = text(p[key], max)
  if (p.slideMeta && typeof p.slideMeta === 'object') {
    const m = p.slideMeta as Record<string, unknown>
    if (typeof m.filepath === 'string' && (m.filepath.length > 500 || m.filepath.includes('\0'))) return null
    result.slideMeta = {
      start: integer(m.start, 1) ? (m.start as number) : undefined,
      no: integer(m.no, 1) ? (m.no as number) : undefined,
      filepath: typeof m.filepath === 'string' ? m.filepath : undefined
    }
  }
  return result
}
