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
  private statusSnapshots = new Map<string, Pick<ProcessSnapshot, 'status' | 'compileError'>>()
  private statusListeners = new Map<string, Set<() => void>>()
  private logListeners = new Map<string, Set<() => void>>()
  private snapshots = new Map<string, ProcessSnapshot>()
  private listeners = new Map<string, Set<() => void>>()
  private lastSeq = new Map<string, number>()

  public getSnapshot = (projectId?: string): ProcessSnapshot =>
    projectId ? this.snapshots.get(projectId) || EMPTY_SNAPSHOT : EMPTY_SNAPSHOT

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
      this.statusSnapshots.set(projectId, { status: snapshot.status, compileError: snapshot.compileError })
      for (const listener of this.statusListeners.get(projectId) || []) listener()
    }
    if (previous.logs !== snapshot.logs) for (const listener of this.logListeners.get(projectId) || []) listener()
    for (const listener of this.listeners.get(projectId) || []) listener()
  }
}

export const processStore = new ProcessStore()

export function useProcessSnapshot(projectId?: string): ProcessSnapshot {
  return useSyncExternalStore(
    (listener) => processStore.subscribe(projectId, listener),
    () => processStore.getSnapshot(projectId),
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
