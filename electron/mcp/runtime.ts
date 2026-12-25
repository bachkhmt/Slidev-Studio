import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { AppSettings } from '../../shared/settings'
import { publishEndpoint, removeEndpoint, type PublishedEndpoint } from './endpoint'
import { createMcpHost, type McpHost } from './host'

export interface McpServerContext {
  /** Write tools must refuse unless this is true (settings.mcp.allowWrite). */
  allowWrite: boolean
}

export interface McpRuntime {
  port: number
  endpoint: PublishedEndpoint
  readonly lastConnectedAt: number | null
  readonly connectedClients: string[]
  setAllowWrite(allowWrite: boolean): void
  rotateToken(): Promise<void>
  stop(): Promise<void>
}

/**
 * Starts the MCP host only when settings.mcp.enabled is on (A9: otherwise no port is
 * opened and no endpoint file is written). Prefers the configured port and falls back to
 * an OS-assigned one when it is busy; the shim always reads the real port from
 * endpoint.json, so the fallback never breaks a client config.
 */
export async function startMcpRuntime(options: {
  settings: AppSettings['mcp']
  configDir: string
  appVersion: string
  createServer: (context: McpServerContext) => McpServer
  onClientConnected?: () => void
}): Promise<McpRuntime | null> {
  if (!options.settings.enabled) return null
  const context: McpServerContext = { allowWrite: options.settings.allowWrite === true }
  // The token is replaced right after publishing; nothing is served before that.
  let host: McpHost | undefined
  let lastConnectedAt: number | null = null
  const connectedClients = new Set<string>()
  const placeholder = { token: '', instanceId: '' }
  const makeHost = () =>
    createMcpHost({
      token: placeholder.token,
      instanceId: placeholder.instanceId,
      createServer: () => options.createServer(context),
      onClientIdentified(clientName) {
        if (connectedClients.has(clientName)) return
        if (connectedClients.size >= 12) {
          const oldest = connectedClients.values().next().value
          if (oldest) connectedClients.delete(oldest)
        }
        connectedClients.add(clientName)
        options.onClientConnected?.()
      },
      onClientConnected() {
        lastConnectedAt = Date.now()
        options.onClientConnected?.()
      }
    })

  host = makeHost()
  let port: number
  try {
    port = await host.listen(options.settings.port)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error
    await host.close().catch(() => {})
    host = makeHost()
    port = await host.listen(0)
  }

  let endpoint: PublishedEndpoint
  try {
    endpoint = await publishEndpoint({ configDir: options.configDir, port, appVersion: options.appVersion })
  } catch (error) {
    await host.close().catch(() => {})
    throw error
  }
  host.setToken(endpoint.token)
  host.setInstanceId(endpoint.instanceId)

  const running = host
  return {
    port,
    get endpoint() {
      return endpoint
    },
    get lastConnectedAt() {
      return lastConnectedAt
    },
    get connectedClients() {
      return [...connectedClients]
    },
    setAllowWrite(allowWrite: boolean) {
      context.allowWrite = allowWrite === true
    },
    async rotateToken() {
      endpoint = await publishEndpoint({ configDir: options.configDir, port, appVersion: options.appVersion })
      running.setToken(endpoint.token)
      running.setInstanceId(endpoint.instanceId)
    },
    async stop() {
      context.allowWrite = false
      await running.close().catch(() => {})
      await removeEndpoint(endpoint)
    }
  }
}
