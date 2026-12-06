import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { publishEndpoint } from '../electron/mcp/endpoint'
import { createMcpHost } from '../electron/mcp/host'

const shim = path.resolve('scripts/mcp-shim.mjs')
const version = '1.0.0'

describe('MCP stdio shim', () => {
  let dir: string
  const close: (() => Promise<unknown>)[] = []

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'studio-shim-'))
  })
  afterEach(async () => {
    for (const stop of close.splice(0).reverse()) await stop()
    await rm(dir, { recursive: true, force: true })
  })

  async function start(message: string, configure = true) {
    const host = createMcpHost({
      token: '',
      instanceId: '',
      createServer: () => {
        const server = new McpServer({ name: 'slidev-studio', version })
        server.registerTool('ping', {}, () => ({ content: [{ type: 'text', text: message }] }))
        return server
      }
    })
    close.push(() => host.close())
    const port = await host.listen(0)
    if (configure) await activate()
    async function activate() {
      const endpoint = await publishEndpoint({ configDir: dir, port, appVersion: version })
      host.setInstanceId(endpoint.instanceId)
      host.setToken(endpoint.token)
    }
    return { host, port, activate }
  }

  it('A7: the SDK client survives an app restart on a different port and token', async () => {
    const first = await start('first')
    const second = await start('second', false)
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [shim],
      env: { SLIDEV_STUDIO_CONFIG_DIR: dir },
      stderr: 'pipe'
    })
    const client = new Client({ name: 'shim-test', version })
    close.push(() => client.close())
    await client.connect(transport)
    expect((await client.callTool({ name: 'ping' })).content).toEqual([{ type: 'text', text: 'first' }])
    const before = JSON.parse(await readFile(path.join(dir, 'mcp', 'endpoint.json'), 'utf8'))
    await first.host.close()
    const calling = client.callTool({ name: 'ping' })
    await new Promise((resolve) => setTimeout(resolve, 300))
    await second.activate()
    const after = JSON.parse(await readFile(path.join(dir, 'mcp', 'endpoint.json'), 'utf8'))
    expect(before.url).not.toBe(after.url)
    expect(before.token).not.toBe(after.token)
    expect((await calling).content).toEqual([{ type: 'text', text: 'second' }])
  })

  function send(line: object, timeout = '500') {
    const child = spawn(process.execPath, [shim], {
      env: { ...process.env, SLIDEV_STUDIO_CONFIG_DIR: dir, SLIDEV_STUDIO_MCP_REQUEST_TIMEOUT_MS: timeout }
    })
    return new Promise<string>((resolve, reject) => {
      let stdout = ''
      let stderr = ''
      child.stdout.setEncoding('utf8').on('data', (chunk) => (stdout += chunk))
      child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk))
      child.on('error', reject)
      child.on('close', (code) => (code === 0 ? resolve(stdout) : reject(new Error(stderr))))
      child.stdin.end(JSON.stringify(line) + '\n')
    })
  }

  it('A7/A8: does not replay a timed-out POST and writes exactly one JSON-RPC line', async () => {
    let posts = 0
    let instanceId: string
    const fake = createServer((req, res) => {
      if (req.method === 'GET') return res.end(JSON.stringify({ instanceId }))
      posts++
      req.resume()
    })
    close.push(async () => {
      fake.closeAllConnections()
      await new Promise((resolve) => fake.close(resolve))
    })
    await new Promise<void>((resolve) => fake.listen(0, '127.0.0.1', resolve))
    const addr = fake.address()
    if (!addr || typeof addr === 'string') throw new Error('Unexpected listener')
    instanceId = (await publishEndpoint({ configDir: dir, port: addr.port, appVersion: version })).instanceId
    const stdout = await send({ jsonrpc: '2.0', id: 42, method: 'tools/call', params: { name: 'ping' } })
    const lines = stdout.trimEnd().split('\n')
    expect(lines).toHaveLength(1)
    expect(JSON.parse(lines[0])).toMatchObject({
      jsonrpc: '2.0',
      id: 42,
      error: { message: expect.stringMatching(/timeout/i) }
    })
    expect(posts).toBe(1)
  })

  it('A8: notifications never produce stdout', async () => {
    await start('ok')
    expect(await send({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBe('')
  })

  it('does not send a bearer token for a dead pid or mismatched health identity', async () => {
    await start('ok')
    const file = path.join(dir, 'mcp', 'endpoint.json')
    const endpoint = JSON.parse(await readFile(file, 'utf8'))
    await writeFile(file, JSON.stringify({ ...endpoint, instanceId: 'wrong' }))
    const stdout = await send({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
    expect(JSON.parse(stdout)).toMatchObject({ id: 2, error: { message: expect.stringMatching(/chưa chạy/) } })
  }, 15_000)
})
