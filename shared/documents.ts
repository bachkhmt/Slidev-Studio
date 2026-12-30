export type CloseChoice = 'save' | 'discard' | 'cancel'
/** Message prefix of a write rejected because the file changed on disk. Errors lose their class over IPC. */
export const STALE_FILE_ERROR = 'STALE_FILE'
export const isStaleFileError = (error: unknown) =>
  String((error as Error | undefined)?.message ?? error).includes(STALE_FILE_ERROR)
export interface PrepareCloseRequest {
  requestId: string
  action: 'window' | 'quit'
}
export interface PrepareCloseReply {
  requestId: string
  status: 'complete' | 'cancel' | 'error'
  message?: string
}
export interface FileStamp {
  mtimeMs: number
  size: number
}
export interface DocumentSnapshot {
  path: string
  content: string
  revision: number
  savedRevision: number
  loading: boolean
  saving: boolean
  error?: string
  readError?: boolean
  guard?: { line: number; reason: string }
  /** Set when the file changed on disk while this snapshot had unsaved edits. */
  conflict?: { detectedAt: number }
  /** Incremented whenever a clean document is reloaded with changed content from disk. */
  diskVersion?: number
}
