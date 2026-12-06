// A lease lasts for the server lifetime, including install/startup; queued
// requests are abortable and acquire no ports or child processes.
export class ServerSlots {
  private active = new Set<string>()
  private queue: Array<{
    id: string
    signal: AbortSignal
    resolve: () => void
    reject: (error: Error) => void
    abort: () => void
  }> = []
  constructor(private limit: () => number) {}
  acquire(id: string, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return Promise.reject(new Error('Đã huỷ khởi chạy'))
    return new Promise((resolve, reject) => {
      const item = { id, signal, resolve, reject, abort: () => {} }
      item.abort = () => {
        this.queue = this.queue.filter((candidate) => candidate !== item)
        reject(new Error('Đã huỷ khởi chạy'))
      }
      signal.addEventListener('abort', item.abort, { once: true })
      this.queue.push(item)
      this.drain()
    })
  }
  release(id: string): void {
    this.active.delete(id)
    this.drain()
  }
  private drain(): void {
    while (this.active.size < this.limit() && this.queue.length) {
      const item = this.queue.shift()!
      item.signal.removeEventListener('abort', item.abort)
      if (item.signal.aborted) {
        item.reject(new Error('Đã huỷ khởi chạy'))
        continue
      }
      this.active.add(item.id)
      item.resolve()
    }
  }
}
