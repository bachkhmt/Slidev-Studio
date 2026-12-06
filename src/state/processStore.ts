import { useSyncExternalStore } from 'react'
import type { ProcessStatus } from '../env'
import type { LogEntry } from '../components/ProcessConsole'

export interface ProcessSnapshot {
  status: ProcessStatus | null
  logs: LogEntry[]
  compileError?: { summary: string; raw: string; file?: string; line?: number; column?: number; slideNo?: number }
}

const EMPTY_SNAPSHOT: ProcessSnapshot = { status: null, logs: [] }

export class ProcessStore {
  private statusListeners = new Map<string, Set<() => void>>()
  private logListeners = new Map<string, Set<() => void>>()
  private snapshots = new Map<string, ProcessSnapshot>()
  private statusSnapshots = new Map<string, ProcessSnapshot>()
  private listeners = new Map<string, Set<() => void>>()
  private lastSeq = new Map<string, number>()

  public getSnapshot = (projectId?: string, includeLogs = true): ProcessSnapshot =>
    projectId ? (includeLogs ? this.snapshots : this.statusSnapshots).get(projectId) || EMPTY_SNAPSHOT : EMPTY_SNAPSHOT

  public release(projectId: string): void {
    this.snapshots.delete(projectId)
    this.statusSnapshots.delete(projectId)
    this.lastSeq.delete(projectId)
    for (const map of [this.statusListeners, this.logListeners, this.listeners])
      for (const listener of map.get(projectId) || []) listener()
  }

  public subscribe = (projectId: string | undefined, listener: () => void): (() => void) => {
    if (!projectId) return () => {}
    const listeners = this.listeners.get(projectId) || new Set<() => void>()
    listeners.add(listener)
    this.listeners.set(projectId, listeners)
    return () => {
      listeners.delete(listener)
      if (!listeners.size) this.listeners.delete(projectId)
    }
  }

  public getStatusSnapshot = (id?: string) => (id ? this.statusSnapshots.get(id) || EMPTY_STATUS : EMPTY_STATUS)
  public subscribeChannel = (id: string | undefined, listener: () => void, channel: 'status' | 'logs') => {
    if (!id) return () => {}
    const map = channel === 'status' ? this.statusListeners : this.logListeners
    const listeners = map.get(id) || new Set<() => void>()
    listeners.add(listener)
    map.set(id, listeners)
    return () => {
      listeners.delete(listener)
      if (!listeners.size) map.delete(id)
    }
  }

  public setStatus(status: ProcessStatus): void {
    const previous = this.getSnapshot(status.projectId)
    const compileError = status.status === 'starting' ? undefined : previous.compileError
    this.update(status.projectId, { ...previous, status, compileError })
  }

  public appendLogs(projectId: string, logs: LogEntry[]): void {
    if (!logs.length) return
    const previous = this.getSnapshot(projectId)
    const lastSeq = this.lastSeq.get(projectId) || 0
    const fresh = logs.filter((line) => line.seq === undefined || line.seq > lastSeq)
    if (!fresh.length) return
    const maxSeq = fresh.reduce((max, line) => Math.max(max, line.seq || max), lastSeq)
    this.lastSeq.set(projectId, maxSeq)
    const merged = [...previous.logs, ...fresh].slice(-1500)
    this.update(projectId, { ...previous, logs: merged })
  }

  public setCompileError(
    projectId: string,
    error: {
      summary?: string
      message?: string
      raw?: string
      file?: string
      line?: number
      column?: number
      slideNo?: number
    }
  ): void {
    const previous = this.getSnapshot(projectId)
    const summary = error.summary || error.message || 'Lỗi biên dịch Slidev'
    this.update(projectId, {
      ...previous,
      compileError: {
        summary,
        raw: error.raw || summary,
        file: error.file,
        line: error.line,
        column: error.column,
        slideNo: error.slideNo
      }
    })
  }

  public clearCompileError(projectId: string): void {
    const previous = this.getSnapshot(projectId)
    if (previous.compileError) this.update(projectId, { ...previous, compileError: undefined })
  }

  public dismissCompileError(projectId: string): void {
    this.clearCompileError(projectId)
  }

  public clearLogs(projectId: string): void {
    const previous = this.getSnapshot(projectId)
    this.update(projectId, { ...previous, logs: [] })
  }

  private update(projectId: string, snapshot: ProcessSnapshot): void {
    const previous = this.getSnapshot(projectId)
    this.snapshots.set(projectId, snapshot)
    if (previous.status !== snapshot.status || previous.compileError !== snapshot.compileError) {
      this.statusSnapshots.set(projectId, { ...snapshot, logs: EMPTY_SNAPSHOT.logs })
      for (const listener of this.statusListeners.get(projectId) || []) listener()
    }
    if (previous.logs !== snapshot.logs) for (const listener of this.logListeners.get(projectId) || []) listener()
    for (const listener of this.listeners.get(projectId) || []) listener()
  }
}

export const processStore = new ProcessStore()

export function useProcessSnapshot(projectId?: string, includeLogs = true): ProcessSnapshot {
  return useSyncExternalStore(
    (listener) => processStore.subscribe(projectId, listener),
    () => processStore.getSnapshot(projectId, includeLogs),
    () => EMPTY_SNAPSHOT
  )
}

const EMPTY_STATUS: Pick<ProcessSnapshot, 'status' | 'compileError'> = { status: null }
export function useProcessStatus(id?: string) {
  return useSyncExternalStore(
    (listener) => processStore.subscribeChannel(id, listener, 'status'),
    () => processStore.getStatusSnapshot(id),
    () => EMPTY_STATUS
  )
}
export function useProcessLogs(id?: string) {
  return useSyncExternalStore(
    (listener) => processStore.subscribeChannel(id, listener, 'logs'),
    () => processStore.getSnapshot(id).logs,
    () => EMPTY_SNAPSHOT.logs
  )
}
export function useLogCount(id?: string) {
  return useSyncExternalStore(
    (listener) => processStore.subscribeChannel(id, listener, 'logs'),
    () => processStore.getSnapshot(id).logs.length,
    () => 0
  )
}
