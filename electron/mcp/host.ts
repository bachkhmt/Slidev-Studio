import http from 'http'
import type { AddressInfo } from 'net'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { tokenMatches } from './endpoint'

/**
 * Local MCP transport (plan .claude/plans/mcp-server.md, section 7).
 *
 * Stateless Streamable HTTP with JSON responses: every POST gets a fresh McpServer and
 * transport, so an app restart never leaves a client with a dead session. Checks run in
 * this order and fail closed: Host (DNS rebinding) -> Origin (browsers) -> path/method
 * -> bearer token -> concurrency -> body size -> JSON.
 */
export interface McpHostOptions {
  token: string
  instanceId: string
  /** Builds a server with its tools registered; called once per request. */
  createServer: () => McpServer
  onClientConnected?: () => void
  onClientIdentified?: (clientName: string) => void
  maxConcurrent?: number
  maxBodyBytes?: number
}

export interface McpHost {
  listen(port: number): Promise<number>
  close(): Promise<void>
  setToken(token: string): void
  setInstanceId(instanceId: string): void
  address(): AddressInfo | null
}

const MCP_PATH = '/mcp'
const HEALTH_PATH = '/mcp/health'

function sendJson(res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  if (res.headersSent) return
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers })
  res.end(JSON.stringify(body))
}
const rpcError = (code: number, message: string) => ({ jsonrpc: '2.0', id: null, error: { code, message } })

function extractInitializeClientName(body: unknown): string | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const record = body as { method?: unknown; params?: { clientInfo?: { name?: unknown } } }
  if (record.method !== 'initialize') return null
  const raw = record.params?.clientInfo?.name
  if (typeof raw !== 'string') return null
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 64)
  return cleaned || null
}

class BodyTooLarge extends Error {}
function readBody(req: http.IncomingMessage, limit: number): Promise<string> {
  const declared = Number(req.headers['content-length'])
  if (Number.isFinite(declared) && declared > limit) return Promise.reject(new BodyTooLarge())
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) {
        req.removeAllListeners('data')
        reject(new BodyTooLarge())
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

export function createMcpHost(options: McpHostOptions): McpHost {
  let token = options.token
  let instanceId = options.instanceId
  const maxConcurrent = options.maxConcurrent ?? 4
  const maxBodyBytes = options.maxBodyBytes ?? 2 * 1024 * 1024
  let active = 0
  let boundPort = 0

  const server = http.createServer((req, res) => {
    void handle(req, res).catch(() => {
      sendJson(res, 500, rpcError(-32603, 'Internal error'))
    })
  })

  async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
    // A rebinding page reaches us under its own host name; only exact loopback names pass.
    const host = req.headers.host
    if (host !== `127.0.0.1:${boundPort}` && host !== `localhost:${boundPort}`)
      return sendJson(res, 403, rpcError(-32000, 'Forbidden host'))
    // MCP clients never send Origin; browsers always do on cross-origin requests.
    if (req.headers.origin !== undefined) return sendJson(res, 403, rpcError(-32000, 'Forbidden origin'))

    const path = (req.url || '').split('?')[0]
    if (path === HEALTH_PATH) {
      if (req.method !== 'GET') return sendJson(res, 405, rpcError(-32000, 'Method not allowed'), { Allow: 'GET' })
      return sendJson(res, 200, { instanceId })
    }
    if (path !== MCP_PATH) return sendJson(res, 404, rpcError(-32000, 'Not found'))
    if (req.method !== 'POST') return sendJson(res, 405, rpcError(-32000, 'Method not allowed'), { Allow: 'POST' })
    if (!tokenMatches(token, req.headers.authorization)) return sendJson(res, 401, rpcError(-32001, 'Unauthorized'))

    if (active >= maxConcurrent) return sendJson(res, 503, rpcError(-32000, 'BUSY: too many concurrent requests'))
    active++
    try {
      let raw: string
      try {
        raw = await readBody(req, maxBodyBytes)
      } catch (error) {
        if (error instanceof BodyTooLarge) {
          sendJson(res, 413, rpcError(-32000, 'Request body too large'), { Connection: 'close' })
          req.resume()
          return
        }
        throw error
      }
      let body: unknown
      try {
        body = JSON.parse(raw)
      } catch {
        return sendJson(res, 400, rpcError(-32700, 'Parse error'))
      }
      const clientName = extractInitializeClientName(body)
      const mcp = options.createServer()
      mcp.server.oninitialized = options.onClientConnected
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
      res.on('close', () => {
        void transport.close().catch(() => {})
        void mcp.close().catch(() => {})
      })
      await mcp.connect(transport)
      await transport.handleRequest(req, res, body)
      if (clientName && res.statusCode === 200) options.onClientIdentified?.(clientName)
    } finally {
      active--
    }
  }

  return {
    listen(port) {
      return new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(port, '127.0.0.1', () => {
          server.removeListener('error', reject)
          boundPort = (server.address() as AddressInfo).port
          resolve(boundPort)
        })
      })
    },
    close() {
      return new Promise((resolve) => {
        server.closeAllConnections?.()
        server.close(() => resolve())
      })
    },
    setToken(next) {
      token = next
    },
    setInstanceId(next) {
      instanceId = next
    },
    address() {
      const address = server.address()
      return address && typeof address === 'object' ? address : null
    }
  }
}
