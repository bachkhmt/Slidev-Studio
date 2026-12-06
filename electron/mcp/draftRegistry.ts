import { randomUUID } from 'node:crypto'
import type { WebContents, IpcMainEvent } from 'electron'
import { ipcMain } from 'electron'
import { canonicalPath } from '../utils/path'
import { MAX_TEXT_BYTES } from '../utils/safeTextFile'
import { ToolError } from './tools/common'

const key = (file: string) => {
  const canonical = canonicalPath(file)
  return process.platform === 'win32' || process.platform === 'darwin' ? canonical.toLowerCase() : canonical
}

export class DraftRegistry {
  private states = new Map<string, { file: string; dirty: boolean; revision: number }>()
  private owner?: WebContents
  private pending = new Map<string, (text: string | null) => void>()

  constructor(private currentWindow: () => WebContents | undefined) {
    ipcMain.on('documents:state', (event, file: unknown, dirty: unknown, revision: unknown) => {
      if (
        !this.isOwner(event) ||
        typeof file !== 'string' ||
        typeof dirty !== 'boolean' ||
        typeof revision !== 'number' ||
        !Number.isSafeInteger(revision) ||
        file.includes('\0')
      )
        return
      this.states.set(file, { file: key(file), dirty, revision })
    })
    ipcMain.on('documents:draft-result', (event, id: unknown, text: unknown) => {
      if (!this.isOwner(event) || typeof id !== 'string') return
      if (text === null || (typeof text === 'string' && Buffer.byteLength(text) <= MAX_TEXT_BYTES))
        this.pending.get(id)?.(text)
    })
  }

  private isOwner(event: IpcMainEvent): boolean {
    const win = this.currentWindow()
    if (!win || event.sender !== win || event.senderFrame !== win.mainFrame) return false
    if (this.owner !== win) {
      this.states.clear()
      this.owner = win
      win.once('destroyed', () => {
        if (this.owner !== win) return
        this.owner = undefined
        this.states.clear()
      })
    }
    return true
  }

  private aliases(file: string): string[] {
    const canonical = key(file)
    return [...this.states.entries()]
      .filter(([, state]) => state.file === canonical)
      .sort(([, a], [, b]) => Number(b.dirty) - Number(a.dirty) || b.revision - a.revision)
      .map(([alias]) => alias)
  }

  isDirty(file: string): boolean {
    return this.aliases(file).some((alias) => this.states.get(alias)?.dirty)
  }

  private request(file: string): Promise<string | null | undefined> {
    const win = this.currentWindow()
    if (!win || win.isDestroyed()) return Promise.resolve(null)
    const id = randomUUID()
    return new Promise((resolve) => {
      const finish = (text: string | null | undefined) => {
        clearTimeout(timer)
        this.pending.delete(id)
        resolve(text)
      }
      const timer = setTimeout(() => finish(undefined), 1000)
      this.pending.set(id, finish)
      try {
        win.send('documents:getDraft', { id, paths: [...new Set([...this.aliases(file), file])] })
      } catch {
        finish(undefined)
      }
    })
  }

  async readDraft(file: string): Promise<string | null> {
    return (await this.request(file)) ?? null
  }

  async assertClean(file: string): Promise<void> {
    const state = await this.request(file)
    if (state === undefined) throw new ToolError('EDITOR_UNAVAILABLE', 'Could not verify that the editor is clean.')
    if (state !== null) throw new ToolError('EDITOR_DIRTY', 'Save or discard the unsaved editor draft before writing.')
  }

  externalWrite(file: string): void {
    const win = this.currentWindow()
    if (!win || win.isDestroyed()) return
    try {
      win.send('documents:external-write', [...new Set([...this.aliases(file), file])])
    } catch {
      /* The existing watcher/stamp checks still catch the change. */
    }
  }
}
