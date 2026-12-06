import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import http from 'node:http'
import net from 'node:net'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { startMcpRuntime, type McpRuntime } from '../electron/mcp/runtime'

let dir: string
const runtimes: McpRuntime[] = []
const blockers: net.Server[] = []
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mcp-runtime-'))
})
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((r) => r.stop()))
  await Promise.all(blockers.splice(0).map((b) => new Promise((r) => b.close(r))))
  await rm(dir, { recursive: true, force: true })
})

const createServer = () => new McpServer({ name: 'studio-test', version: '0.0.0' })
function occupy(port = 0): Promise<number> {
  return new Promise((resolve) => {
    const blocker = net.createServer()
    blockers.push(blocker)
    blocker.listen(port, '127.0.0.1', () => resolve((blocker.address() as net.AddressInfo).port))
  })
}
async function freePort(): Promise<number> {
  const port = await occupy()
  await new Promise((r) => blockers.pop()!.close(r))
  return port
}
function health(port: number): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port, path: '/mcp/health', headers: { Host: `127.0.0.1:${port}` } }, (res) => {
        let body = ''
        res.on('data', (c) => (body += c))
        res.on('end', () => resolve({ status: res.statusCode || 0, body }))
      })
      .on('error', reject)
  })
}
async function start(settings: { enabled: boolean; port: number; allowWrite: boolean }) {
  const runtime = await startMcpRuntime({ settings, configDir: dir, appVersion: '9.9.9', createServer })
  if (runtime) runtimes.push(runtime)
  return runtime
}

describe('MCP runtime lifecycle (A9)', () => {
  it('opens no port and writes no endpoint when MCP is disabled (the default)', async () => {
    const port = await freePort()
    expect(await start({ enabled: false, port, allowWrite: false })).toBeNull()
    expect(existsSync(join(dir, 'mcp', 'endpoint.json'))).toBe(false)
    await expect(health(port)).rejects.toThrow(/ECONNREFUSED/)
  })
  it('listens on the configured port and publishes a matching endpoint', async () => {
    const port = await freePort()
    const runtime = (await start({ enabled: true, port, allowWrite: false }))!
    expect(runtime.port).toBe(port)
    const endpoint = JSON.parse(await readFile(join(dir, 'mcp', 'endpoint.json'), 'utf8'))
    expect(endpoint.url).toBe(`http://127.0.0.1:${port}/mcp`)
    expect(endpoint.appVersion).toBe('9.9.9')
    const res = await health(port)
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body)).toEqual({ instanceId: endpoint.instanceId })
  })
  it('falls back to a free port when the configured one is busy, and publishes that port', async () => {
    const busy = await occupy()
    const runtime = (await start({ enabled: true, port: busy, allowWrite: false }))!
    expect(runtime.port).not.toBe(busy)
    const endpoint = JSON.parse(await readFile(join(dir, 'mcp', 'endpoint.json'), 'utf8'))
    expect(endpoint.url).toBe(`http://127.0.0.1:${runtime.port}/mcp`)
    expect((await health(runtime.port)).status).toBe(200)
  })
  it('stop closes the port and removes its endpoint file', async () => {
    const runtime = (await start({ enabled: true, port: await freePort(), allowWrite: false }))!
    const port = runtime.port
    await runtime.stop()
    runtimes.length = 0
    expect(existsSync(join(dir, 'mcp', 'endpoint.json'))).toBe(false)
    await expect(health(port)).rejects.toThrow(/ECONNREFUSED/)
  })
  it('passes allowWrite to the server factory context', async () => {
    let seen: boolean | undefined
    const runtime = await startMcpRuntime({
      settings: { enabled: true, port: await freePort(), allowWrite: true },
      configDir: dir,
      appVersion: '1',
      createServer: (context) => {
        seen = context.allowWrite
        return createServer()
      }
    })
    runtimes.push(runtime!)
    const { token } = JSON.parse(await readFile(join(dir, 'mcp', 'endpoint.json'), 'utf8'))
    const status = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: runtime!.port,
          method: 'POST',
          path: '/mcp',
          headers: {
            Host: `127.0.0.1:${runtime!.port}`,
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream'
          }
        },
        (res) => {
          res.resume()
          res.on('end', () => resolve(res.statusCode || 0))
        }
      )
      req.on('error', reject)
      req.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } }
        })
      )
    })
    expect(status).toBe(200)
    expect(seen).toBe(true)
  })
})
