import { afterEach, describe, expect, it, vi } from 'vitest'
import http from 'node:http'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { z } from 'zod'
import { createMcpHost, type McpHost } from '../electron/mcp/host'

const TOKEN = 'a'.repeat(64)
const hosts: McpHost[] = []
afterEach(async () => {
  await Promise.all(hosts.splice(0).map((h) => h.close()))
})

let gate: Promise<void> = Promise.resolve()
function testServer() {
  const server = new McpServer({ name: 'test', version: '0.0.0' })
  server.registerTool('ping', { description: 'ping', inputSchema: { text: z.string() } }, async ({ text }) => ({
    content: [{ type: 'text', text: `pong ${text}` }]
  }))
  server.registerTool('slow', { description: 'waits for the test gate' }, async () => {
    await gate
    return { content: [{ type: 'text', text: 'done' }] }
  })
  return server
}
async function start(options: Partial<Parameters<typeof createMcpHost>[0]> = {}) {
  const host = createMcpHost({ token: TOKEN, instanceId: 'inst-1', createServer: testServer, ...options })
  hosts.push(host)
  const port = await host.listen(0)
  return { host, port }
}

type Rpc = { result?: { serverInfo: { name: string } }; error?: { code: number; message: string }; instanceId?: string }
type Res = { status: number; body: string; json: () => Rpc }
function request(
  port: number,
  { method = 'POST', path = '/mcp', headers = {}, body }: { method?: string; path?: string; headers?: Record<string, string>; body?: string | Buffer }
): Promise<Res> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
        headers: {
          Host: `127.0.0.1:${port}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          ...headers
        }
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          resolve({ status: res.statusCode || 0, body: text, json: () => JSON.parse(text) })
        })
      }
    )
    req.on('error', reject)
    if (body !== undefined) req.write(body)
    req.end()
  })
}
const auth = { Authorization: `Bearer ${TOKEN}` }
const rpc = (method: string, params: unknown = {}, id = 1) => JSON.stringify({ jsonrpc: '2.0', id, method, params })
const initialize = rpc('initialize', {
  protocolVersion: '2025-06-18',
  capabilities: {},
  clientInfo: { name: 'raw', version: '0' }
})
const callTool = (name: string, args: unknown = {}, id = 1) => rpc('tools/call', { name, arguments: args }, id)

describe('MCP host transport security (A3)', () => {
  it('serves a valid initialize over loopback with the token', async () => {
    const { port } = await start()
    const res = await request(port, { headers: auth, body: initialize })
    expect(res.status).toBe(200)
    expect(res.json().result.serverInfo.name).toBe('test')
  })
  it('rejects a missing token with 401', async () => {
    const { port } = await start()
    expect((await request(port, { body: initialize })).status).toBe(401)
  })
  it('rejects a wrong token with 401', async () => {
    const { port } = await start()
    const res = await request(port, { headers: { Authorization: `Bearer ${'b'.repeat(64)}` }, body: initialize })
    expect(res.status).toBe(401)
  })
  it('rejects the old token after rotation and accepts the new one', async () => {
    const { host, port } = await start()
    host.setToken('c'.repeat(64))
    expect((await request(port, { headers: auth, body: initialize })).status).toBe(401)
    const res = await request(port, { headers: { Authorization: `Bearer ${'c'.repeat(64)}` }, body: initialize })
    expect(res.status).toBe(200)
  })
  it('rejects any request carrying an Origin header (browsers) with 403', async () => {
    const { port } = await start()
    const res = await request(port, { headers: { ...auth, Origin: 'http://127.0.0.1:3000' }, body: initialize })
    expect(res.status).toBe(403)
  })
  it.each(['evil.example:80', 'attacker.test', '127.0.0.1', '127.0.0.1:1'])(
    'rejects Host %s with 403 (DNS rebinding)',
    async (hostHeader) => {
      const { port } = await start()
      const res = await request(port, { headers: { ...auth, Host: hostHeader }, body: initialize })
      expect(res.status).toBe(403)
    }
  )
  it('accepts Host localhost:<port>', async () => {
    const { port } = await start()
    const res = await request(port, { headers: { ...auth, Host: `localhost:${port}` }, body: initialize })
    expect(res.status).toBe(200)
  })
  it.each(['GET', 'DELETE', 'PUT'])('answers %s /mcp with 405', async (method) => {
    const { port } = await start()
    const res = await request(port, { method, headers: auth })
    expect(res.status).toBe(405)
  })
  it('answers unknown paths with 404', async () => {
    const { port } = await start()
    expect((await request(port, { path: '/other', headers: auth, body: initialize })).status).toBe(404)
  })
  it('serves GET /mcp/health without a token, exposing only the instance id', async () => {
    const { port } = await start()
    const res = await request(port, { method: 'GET', path: '/mcp/health' })
    expect(res.status).toBe(200)
    expect(res.json()).toEqual({ instanceId: 'inst-1' })
  })
  it('still applies the Host check to /mcp/health', async () => {
    const { port } = await start()
    expect((await request(port, { method: 'GET', path: '/mcp/health', headers: { Host: 'evil.test' } })).status).toBe(
      403
    )
  })
  it('answers malformed JSON with 400 and a JSON-RPC parse error', async () => {
    const { port } = await start()
    const res = await request(port, { headers: auth, body: '{not json' })
    expect(res.status).toBe(400)
    expect(res.json().error.code).toBe(-32700)
  })
  it('listens on 127.0.0.1 only', async () => {
    const { host } = await start()
    expect(host.address()?.address).toBe('127.0.0.1')
  })
})

describe('MCP host limits (A6b)', () => {
  it('rejects a body over 2 MB with 413', async () => {
    const { port } = await start()
    const big = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(2 * 1024 * 1024) } })
    expect((await request(port, { headers: auth, body: big })).status).toBe(413)
  })
  it('answers the 5th concurrent request with 503 BUSY and recovers afterwards', async () => {
    let release!: () => void
    gate = new Promise((r) => (release = r))
    const { port } = await start()
    const inFlight = [1, 2, 3, 4].map((id) => request(port, { headers: auth, body: callTool('slow', {}, id) }))
    await new Promise((r) => setTimeout(r, 100))
    const fifth = await request(port, { headers: auth, body: callTool('ping', { text: 'x' }, 5) })
    expect(fifth.status).toBe(503)
    expect(fifth.json().error.message).toMatch(/BUSY/)
    release()
    const done = await Promise.all(inFlight)
    expect(done.map((r) => r.status)).toEqual([200, 200, 200, 200])
    gate = Promise.resolve()
    expect((await request(port, { headers: auth, body: callTool('ping', { text: 'y' }) })).status).toBe(200)
  })
})

describe('MCP host with the SDK client (stateless)', () => {
  it('lists and calls tools across separate stateless requests', async () => {
    const onClientConnected = vi.fn()
    const { port } = await start({ onClientConnected })
    const notification = JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })
    expect((await request(port, { body: notification })).status).toBe(401)
    expect(onClientConnected).not.toHaveBeenCalled()
    const client = new Client({ name: 'sdk-client', version: '0.0.0' })
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
        requestInit: { headers: auth }
      })
    )
    expect(onClientConnected).toHaveBeenCalledOnce()
    const tools = await client.listTools()
    expect(tools.tools.map((t) => t.name).sort()).toEqual(['ping', 'slow'])
    const result = await client.callTool({ name: 'ping', arguments: { text: 'hi' } })
    expect(result.content).toEqual([{ type: 'text', text: 'pong hi' }])
    await client.close()
  })
})
