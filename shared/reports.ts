export const BK_STYLE2_MARKDOWN = 'BK_style2_md'
export type ReportRenderer = 'pandoc-latex'

export interface ReportErrorLocation {
  file: string
  line: number
  message: string
}

export type LatexEngine = 'tectonic' | 'pdflatex' | 'xelatex' | 'lualatex'
export interface SyncPoint {
  page: number
  file: string
  line: number
  x: number
  y: number
}
export interface LatexIssue {
  severity: 'error' | 'warning' | 'box'
  message: string
  file?: string
  line?: number
}
export interface ReportSnapshot {
  entry?: string
  issues?: LatexIssue[]
  projectId: string
  state: 'idle' | 'compiling' | 'ready' | 'error' | 'cancelled'
  logs: string[]
  error?: string
  errorLocation?: ReportErrorLocation
  warning?: string
  compiledAt?: number
  builtWith?: string
  buildMode?: 'incremental' | 'clean'
  hint?: string
}

export interface TexInstallation {
  id: string
  label: string
  engines: LatexEngine[]
}
export interface CompileOptions {
  installation?: string
  clean?: boolean
}
export interface CompilerInfo {
  installations?: TexInstallation[]
  available: boolean
  version?: string
  engines?: LatexEngine[]
}

export interface ReportsAPI {
  compiler: () => Promise<CompilerInfo>
  installCompiler: () => Promise<CompilerInfo>
  status: (projectId: string) => Promise<ReportSnapshot>
  compile: (
    projectId: string,
    entryFile: string,
    automatic?: boolean,
    engine?: LatexEngine,
    options?: CompileOptions
  ) => Promise<ReportSnapshot>
  cancel: (projectId: string) => Promise<void>
  latexPreview: (id: string, entry: string) => Promise<{ pdf: Uint8Array | null; points: SyncPoint[] }>
  readPdf: (projectId: string, entryFile: string, reference?: boolean) => Promise<Uint8Array | null>
  exportPdf: (projectId: string, entryFile: string) => Promise<string | null>
  onChange: (callback: (snapshot: ReportSnapshot) => void) => () => void
}
