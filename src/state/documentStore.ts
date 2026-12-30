import type { AppSettings } from '../../shared/settings'
import {
  STALE_FILE_ERROR,
  isStaleFileError,
  type CloseChoice,
  type DocumentSnapshot,
  type FileStamp
} from '../../shared/documents'
import { checkSlideMarkdown } from '../lib/markdownGuard'

export const documentKey = (p: string) =>
  /^[a-z]:/i.test(p)
    ? p
        .replace(/\\/g, '/')
        .replace(/\/{2,}/g, '/')
        .toLowerCase()
    : p.replace(/\\/g, '/')
const inside = (file: string, root?: string) =>
  !root || documentKey(file).startsWith(`${documentKey(root).replace(/\/$/, '')}/`)
type Entry = {
  snapshot: DocumentSnapshot
  read?: Promise<void>
  writes: Promise<void>
  timer?: ReturnType<typeof setTimeout>
  writable: boolean
  markdownReport?: boolean
  stamp?: FileStamp
}
type IO = {
  readFile: (path: string) => Promise<string>
  /** Rejects with a STALE_FILE message when `expectedStamp` no longer matches the disk; may resolve to the new stamp. */
  writeFile: (path: string, text: string, expectedStamp?: FileStamp) => Promise<unknown>
  statFile?: (path: string) => Promise<FileStamp>
  /** Receives the full set of document paths whenever it changes, so the host can watch them. */
  watch?: (paths: string[]) => void
  draftState?: (path: string, dirty: boolean, revision: number) => void
}
const isStamp = (value: unknown): value is FileStamp =>
  !!value &&
  typeof value === 'object' &&
  Number.isFinite((value as FileStamp).mtimeMs) &&
  Number.isFinite((value as FileStamp).size)
const sameStamp = (a?: FileStamp, b?: FileStamp) => !!a && !!b && a.mtimeMs === b.mtimeMs && a.size === b.size
const isDirty = (entry: Entry) => entry.snapshot.revision !== entry.snapshot.savedRevision
const CONFLICT_REASON = 'Tệp đã có thay đổi bên ngoài trong lúc bạn đang sửa.'
export class DocumentStore {
  private entries = new Map<string, Entry>()
  private listeners = new Map<string, Set<() => void>>()
  private closeTask?: Promise<boolean>
  private closeScope?: string
  private settings!: AppSettings['editor']
  private watchQueued = false
  private watchedKey = ''
  constructor(private io: IO) {}
  private queueWatch() {
    if (!this.io.watch || this.watchQueued) return
    this.watchQueued = true
    queueMicrotask(() => {
      this.watchQueued = false
      const paths = [...this.entries.values()].map((e) => e.snapshot.path)
      const key = paths.map(documentKey).sort().join('\n')
      if (key === this.watchedKey) return
      this.watchedKey = key
      this.io.watch?.(paths)
    })
  }
  configure(settings: AppSettings['editor']) {
    this.settings = settings
    for (const entry of this.entries.values()) this.schedule(entry)
  }
  get(path: string): DocumentSnapshot {
    const key = documentKey(path)
    let entry = this.entries.get(key)
    if (!entry) {
      entry = {
        snapshot: { path, content: '', revision: 0, savedRevision: 0, loading: true, saving: false },
        writes: Promise.resolve(),
        writable: true
      }
      this.entries.set(key, entry)
      this.queueWatch()
      this.io.draftState?.(path, false, 0)
    }
    return entry.snapshot
  }
  subscribe(path: string, fn: () => void) {
    const key = documentKey(path),
      listeners = this.listeners.get(key) || new Set<() => void>()
    listeners.add(fn)
    this.listeners.set(key, listeners)
    return () => {
      listeners.delete(fn)
      if (!listeners.size) this.listeners.delete(key)
    }
  }
  private update(entry: Entry, patch: Partial<DocumentSnapshot>) {
    const revision = entry.snapshot.revision
    const wasDirty = isDirty(entry)
    entry.snapshot = { ...entry.snapshot, ...patch }
    if (entry.snapshot.revision !== revision || isDirty(entry) !== wasDirty)
      this.io.draftState?.(entry.snapshot.path, isDirty(entry), entry.snapshot.revision)
    for (const fn of this.listeners.get(documentKey(entry.snapshot.path)) || []) fn()
  }
  async load(path: string, reload = false): Promise<void> {
    this.get(path)
    const entry = this.entries.get(documentKey(path))!
    if (entry.read) return entry.read
    // Reloading may never overwrite an unsaved revision.
    if (entry.snapshot.revision !== entry.snapshot.savedRevision) return
    entry.read = (async () => {
      const stamp = await this.io.statFile?.(path)
      if (entry.snapshot.revision !== entry.snapshot.savedRevision) return
      if (
        !entry.snapshot.loading &&
        !reload &&
        (!stamp || (entry.stamp?.mtimeMs === stamp.mtimeMs && entry.stamp?.size === stamp.size))
      )
        return
      const revision = entry.snapshot.revision
      const wasLoaded = !entry.snapshot.loading
      this.update(entry, { loading: true, readError: false, error: undefined })
      const content = await this.io.readFile(path)
      if (entry.snapshot.revision === revision) {
        const externalChanged = wasLoaded && content !== entry.snapshot.content
        entry.stamp = stamp
        this.update(entry, {
          content,
          loading: false,
          readError: false,
          error: undefined,
          ...(externalChanged ? { diskVersion: (entry.snapshot.diskVersion || 0) + 1 } : {})
        })
      }
    })()
      .catch((error) => {
        this.update(entry, { loading: false, readError: true, error: String(error.message || error) })
      })
      .finally(() => {
        entry.read = undefined
      })
    return entry.read
  }
  setWritable(path: string, writable: boolean) {
    this.get(path)
    this.entries.get(documentKey(path))!.writable = writable
  }
  setMarkdownReport(path: string, enabled: boolean) {
    this.get(path)
    this.entries.get(documentKey(path))!.markdownReport = enabled
  }
  edit(path: string, content: string) {
    this.get(path)
    const entry = this.entries.get(documentKey(path))!
    if (
      !entry.writable ||
      this.closeTask ||
      entry.snapshot.loading ||
      entry.snapshot.readError ||
      content === entry.snapshot.content
    )
      return
    this.update(entry, { content, revision: entry.snapshot.revision + 1, error: undefined, guard: undefined })
    this.schedule(entry)
  }
  private schedule(entry: Entry) {
    clearTimeout(entry.timer)
    if (
      !this.settings ||
      this.settings.autoSave !== 'afterDelay' ||
      !entry.writable ||
      entry.snapshot.conflict ||
      entry.snapshot.revision === entry.snapshot.savedRevision
    )
      return
    entry.timer = setTimeout(() => {
      void this.save(entry.snapshot.path, false).catch(() => {})
    }, this.settings.autoSaveDelayMs)
  }
  private guarded(entry: Entry) {
    if (entry.markdownReport) return false
    if (!this.settings?.autoSaveGuard || !entry.snapshot.path.toLowerCase().endsWith('.md')) return false
    const check = checkSlideMarkdown(entry.snapshot.content)
    if (!check.ok) {
      this.update(entry, { guard: { line: check.line, reason: check.reason } })
      return true
    }
    return false
  }
  /**
   * Writes the draft. The write carries the stamp of the version this draft was based on,
   * so the host refuses it (STALE_FILE) if the file changed on disk meanwhile; the entry
   * is then marked as conflicted instead of overwriting the external change. `force`
   * skips that check and is only used after the user explicitly chose to keep their draft.
   */
  async save(path: string, manual = true, force = false): Promise<void> {
    const entry = this.entries.get(documentKey(path))
    if (!entry) return
    clearTimeout(entry.timer)
    if (entry.snapshot.revision === entry.snapshot.savedRevision) {
      await entry.writes.catch(() => {})
      return
    }
    if (!entry.writable) throw new Error('File đang ở chế độ chỉ xem.')
    if (entry.snapshot.conflict && !force) {
      if (!manual) return
      throw new Error(`${STALE_FILE_ERROR}: ${CONFLICT_REASON}`)
    }
    if (!manual && this.guarded(entry)) return
    // Resolve the snapshot at execution time so duplicate requests coalesce.
    const task = entry.writes
      .catch(() => {})
      .then(async () => {
        const { revision, content, savedRevision } = entry.snapshot
        if (revision === savedRevision) return
        this.update(entry, { saving: true })
        try {
          const expected = force ? undefined : entry.stamp
          const result = expected
            ? await this.io.writeFile(entry.snapshot.path, content, expected)
            : await this.io.writeFile(entry.snapshot.path, content)
          entry.stamp = isStamp(result) ? result : await this.io.statFile?.(entry.snapshot.path).catch(() => undefined)
          this.update(entry, {
            savedRevision: revision,
            saving: false,
            error: undefined,
            guard: undefined,
            conflict: undefined
          })
        } catch (error: any) {
          if (isStaleFileError(error)) this.update(entry, { saving: false, conflict: { detectedAt: Date.now() } })
          else this.update(entry, { saving: false, error: error.message || String(error) })
          throw error
        }
      })
    entry.writes = task
    await task
  }
  blur(path: string) {
    if (this.settings?.autoSave === 'onBlur') void this.save(path, false).catch(() => {})
  }
  /** Compares an open document with the disk: reloads it when clean, flags a conflict when dirty. */
  async checkDisk(path: string): Promise<void> {
    const entry = this.entries.get(documentKey(path))
    if (!entry || entry.read || entry.snapshot.loading || entry.snapshot.saving || !this.io.statFile) return
    if (!isDirty(entry)) {
      await this.load(entry.snapshot.path)
      return
    }
    if (entry.snapshot.conflict || !entry.stamp) return
    const base = entry.stamp
    const stamp = await this.io.statFile(entry.snapshot.path).catch(() => undefined)
    // Re-check after the await: a save may have started or finished in the meantime, in
    // which case `stamp` may predate our own write and must not be read as a conflict.
    if (!stamp || entry.stamp !== base || entry.snapshot.saving || entry.snapshot.conflict || !isDirty(entry)) return
    if (!sameStamp(stamp, entry.stamp)) this.update(entry, { conflict: { detectedAt: Date.now() } })
  }
  async handleExternalChange(paths: string[]): Promise<void> {
    const keys = new Set(paths.map(documentKey))
    await Promise.all(
      [...this.entries.entries()].filter(([key]) => keys.has(key)).map(([, e]) => this.checkDisk(e.snapshot.path))
    )
  }
  getDraft(paths: readonly string[]): string | null {
    for (const file of paths) {
      const entry = this.entries.get(documentKey(file))
      if (entry && isDirty(entry)) return entry.snapshot.content
    }
    return null
  }
  async reloadAfterExternalWrite(paths: readonly string[]): Promise<void> {
    const keys = new Set(paths.map(documentKey))
    await Promise.all(
      [...this.entries]
        .filter(([key]) => keys.has(key))
        .map(([, entry]) => {
          const file = entry.snapshot.path
          return isDirty(entry) ? this.checkDisk(file) : this.load(file, true)
        })
    )
  }
  /** Checks every document someone is currently displaying (fallback for missed watcher events). */
  async checkOpen(): Promise<void> {
    await Promise.all(
      [...this.entries.entries()]
        .filter(([key]) => this.listeners.get(key)?.size)
        .map(([, e]) => this.checkDisk(e.snapshot.path))
    )
  }
  private async adoptDisk(entry: Entry, allowMissing = false): Promise<void> {
    try {
      const stamp = await this.io.statFile?.(entry.snapshot.path).catch(() => undefined)
      const content = await this.io.readFile(entry.snapshot.path)
      entry.stamp = stamp
      this.update(entry, {
        content,
        savedRevision: entry.snapshot.revision,
        loading: false,
        readError: false,
        error: undefined,
        guard: undefined,
        conflict: undefined,
        diskVersion: (entry.snapshot.diskVersion || 0) + 1
      })
    } catch (error: any) {
      if (!allowMissing) throw error
      // File was deleted externally or its project was unregistered; clear dirty state so discard/close never deadlocks.
      entry.stamp = undefined
      this.update(entry, {
        savedRevision: entry.snapshot.revision,
        loading: false,
        readError: true,
        error: String(error?.message || error),
        guard: undefined,
        conflict: undefined
      })
    }
  }
  /** Resolves a conflict by the user's explicit choice: keep the draft (overwrite) or take the disk version. */
  async resolveConflict(path: string, choice: 'mine' | 'disk'): Promise<void> {
    const entry = this.entries.get(documentKey(path))
    if (!entry) return
    clearTimeout(entry.timer)
    if (choice === 'mine') {
      await this.save(entry.snapshot.path, true, true)
      return
    }
    await entry.writes.catch(() => {})
    await this.adoptDisk(entry, true)
  }
  async flushProject(root?: string) {
    let conflicted = 0
    for (const e of this.entries.values()) {
      if (!inside(e.snapshot.path, root)) continue
      // Never write over an external change implicitly; the user has to resolve it first.
      if (e.snapshot.conflict && isDirty(e)) {
        conflicted++
        continue
      }
      await this.save(e.snapshot.path)
    }
    if (conflicted) throw new Error(`${STALE_FILE_ERROR}: ${conflicted} tệp đang xung đột. ${CONFLICT_REASON}`)
  }
  flushAll() {
    return this.flushProject()
  }
  prepareClose(
    root: string | undefined,
    choose: (files: string[], reason: string) => Promise<CloseChoice>
  ): Promise<boolean> {
    const scope = root ? documentKey(root) : '*'
    if (this.closeTask)
      return this.closeScope === scope
        ? this.closeTask
        : this.closeTask.then((ok) => (ok ? this.prepareClose(root, choose) : false))
    this.closeScope = scope
    const run = async () => {
      const selected = [...this.entries.values()].filter((e) => inside(e.snapshot.path, root))
      selected.forEach((e) => clearTimeout(e.timer))
      await Promise.all(selected.map((e) => e.writes.catch(() => {})))
      let dirty = selected.filter((e) => e.snapshot.revision !== e.snapshot.savedRevision)
      if (!dirty.length) return true
      if (this.settings?.autoSave !== 'off') {
        for (const e of dirty)
          if (!e.snapshot.error && !e.snapshot.conflict && !this.guarded(e))
            await this.save(e.snapshot.path, false).catch(() => {})
      }
      dirty = selected.filter((e) => e.snapshot.revision !== e.snapshot.savedRevision)
      if (!dirty.length) return true
      // Freeze which files the user is told are conflicted: one that becomes conflicted
      // while the dialog is open was not presented as such, so it must not be forced.
      const shownConflicted = new Set(dirty.filter((e) => e.snapshot.conflict))
      const choice = await choose(
        dirty.map((e) => e.snapshot.path),
        dirty
          .map(
            (e) =>
              (e.snapshot.conflict &&
                `${CONFLICT_REASON} "Lưu" sẽ ghi đè thay đổi bên ngoài; "Bỏ thay đổi" sẽ giữ bản trên đĩa.`) ||
              e.snapshot.error ||
              e.snapshot.guard?.reason ||
              'Tự động lưu đang tắt.'
          )
          .join('\n')
      )
      if (choice === 'cancel') return false
      if (choice === 'discard') {
        for (const e of dirty) {
          await e.writes.catch(() => {})
          await this.adoptDisk(e, true)
        }
        return true
      }
      try {
        // 'save' is the user's explicit decision, so conflicted drafts overwrite the disk;
        // every other file still goes through the stamp check.
        for (const e of dirty) await this.save(e.snapshot.path, true, shownConflicted.has(e))
        return true
      } catch {
        return false
      }
    }
    this.closeTask = run().finally(() => {
      this.closeTask = undefined
    })
    return this.closeTask
  }
  releaseProject(root: string, force = false) {
    for (const [key, e] of this.entries)
      if (inside(e.snapshot.path, root) && (force || e.snapshot.revision === e.snapshot.savedRevision)) {
        clearTimeout(e.timer)
        if (isDirty(e)) this.io.draftState?.(e.snapshot.path, false, e.snapshot.revision)
        this.entries.delete(key)
        this.listeners.delete(key)
        this.queueWatch()
      }
  }
  /** Unsaved drafts at or below a path; evictPath would discard them. */
  dirtyUnder(pathOrDir: string): string[] {
    const targetKey = documentKey(pathOrDir).replace(/\/$/, '')
    return [...this.entries]
      .filter(([key, e]) => (key === targetKey || key.startsWith(`${targetKey}/`)) && isDirty(e))
      .map(([, e]) => e.snapshot.path)
  }
  evictPath(pathOrDir: string) {
    const targetKey = documentKey(pathOrDir).replace(/\/$/, '')
    for (const [key, e] of this.entries) {
      if (key === targetKey || key.startsWith(`${targetKey}/`)) {
        clearTimeout(e.timer)
        if (isDirty(e)) this.io.draftState?.(e.snapshot.path, false, e.snapshot.revision)
        this.entries.delete(key)
        this.listeners.delete(key)
        this.queueWatch()
      }
    }
  }
  releaseFile(path: string) {
    const key = documentKey(path),
      e = this.entries.get(key)
    if (e && e.snapshot.revision === e.snapshot.savedRevision && !this.listeners.get(key)?.size) {
      clearTimeout(e.timer)
      this.entries.delete(key)
      this.queueWatch()
    }
  }
  reset() {
    for (const e of this.entries.values()) {
      clearTimeout(e.timer)
      if (isDirty(e)) this.io.draftState?.(e.snapshot.path, false, e.snapshot.revision)
    }
    this.entries.clear()
    this.listeners.clear()
    this.queueWatch()
  }
}
