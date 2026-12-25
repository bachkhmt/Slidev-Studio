import type { McpStatus } from '../../shared/mcp'
import type { AppSettings } from '../../shared/settings'
import type { McpRuntime } from './runtime'

type Settings = AppSettings['mcp']

export function createMcpController(options: {
  start(settings: Settings, onClientConnected: () => void): Promise<McpRuntime | null>
  notify(status: McpStatus): void
  onError?(error: unknown): void
}) {
  let runtime: McpRuntime | null = null
  let desired: Settings | undefined
  let preferredPort: number | undefined
  let lastCallAt: number | null = null
  let failed = false
  let closed = false
  let queue = Promise.resolve()

  function enqueue(operation: () => Promise<void>): Promise<void> {
    const task = queue.then(operation)
    queue = task.catch(() => {})
    return task
  }

  function getStatus(): McpStatus {
    return {
      running: runtime !== null,
      port: runtime?.port ?? null,
      lastConnectedAt: runtime?.lastConnectedAt ?? null,
      lastCallAt,
      failed,
      connectedClients: runtime?.connectedClients ?? []
    }
  }

  function notify() {
    options.notify(getStatus())
  }

  async function clear() {
    const previous = runtime
    runtime = null
    lastCallAt = null
    await previous?.stop()
  }

  return {
    getStatus,
    recordCall() {
      if (!runtime) return
      lastCallAt = Date.now()
      notify()
    },
    apply(settings: Settings) {
      if (closed) return Promise.resolve()
      desired = { ...settings }
      if (!desired.enabled || !desired.allowWrite) runtime?.setAllowWrite(false)
      return enqueue(async () => {
        if (closed || !desired) return
        try {
          if (runtime && (!desired.enabled || desired.port !== preferredPort)) await clear()
          if (closed) return
          if (!runtime && desired.enabled) {
            preferredPort = desired.port
            runtime = await options.start({ ...desired, allowWrite: false }, notify)
          }
          if (closed || !desired.enabled || (runtime && desired.port !== preferredPort)) await clear()
          else runtime?.setAllowWrite(desired.allowWrite)
          failed = false
        } catch (error) {
          options.onError?.(error)
          failed = true
        }
        notify()
      })
    },
    rotateToken() {
      return enqueue(async () => {
        if (!runtime || closed || !desired?.enabled) throw new Error('MCP server chưa chạy.')
        await runtime.rotateToken()
      })
    },
    stop() {
      closed = true
      runtime?.setAllowWrite(false)
      return enqueue(clear)
    }
  }
}
