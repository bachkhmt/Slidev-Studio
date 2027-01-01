// Per-file async mutex shared by every main-process writer (editor saves, MCP tools).
// Callers with the same key run strictly one after another in arrival order; a caller
// that cannot acquire the lock within `timeoutMs` rejects with BUSY and never runs.
const tails = new Map<string, Promise<void>>()

function lockKey(key: string): string {
  const normalized = key.replace(/\\/g, '/')
  return process.platform === 'win32' || process.platform === 'darwin' ? normalized.toLowerCase() : normalized
}

export function withFileLock<T>(key: string, fn: () => Promise<T>, timeoutMs = 5000): Promise<T> {
  const k = lockKey(key)
  const previous = tails.get(k) ?? Promise.resolve()
  let release!: () => void
  const mine = new Promise<void>((resolve) => {
    release = resolve
  })
  const tail = previous.then(() => mine)
  tails.set(k, tail)
  void tail.then(() => {
    if (tails.get(k) === tail) tails.delete(k)
  })

  return new Promise<T>((resolve, reject) => {
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      reject(new Error(`BUSY: tệp đang được ghi bởi một thao tác khác (${key})`))
    }, timeoutMs)
    void previous.then(async () => {
      if (timedOut) {
        release()
        return
      }
      clearTimeout(timer)
      try {
        resolve(await fn())
      } catch (error) {
        reject(error)
      } finally {
        release()
      }
    })
  })
}
