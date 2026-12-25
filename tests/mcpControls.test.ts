import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMcpController } from '../electron/mcp/controller'
import { buildMcpClientConfig, findMcpNode } from '../electron/mcp/clientConfig'
import { startMcpRuntime } from '../electron/mcp/runtime'

describe('MCP Settings controls', () => {
  let dir: string
  let controller: ReturnType<typeof createMcpController>
  let endpointFile: string
  const notify = vi.fn()
  const settings = { enabled: true, allowWrite: false, port: 0 }
  const endpoint = async () => JSON.parse(await readFile(endpointFile, 'utf8'))

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'studio-mcp-controls-'))
    endpointFile = path.join(dir, 'mcp', 'endpoint.json')
    controller = createMcpController({
      start: (settings) =>
        startMcpRuntime({
          settings,
          configDir: dir,
          appVersion: '1.0.0',
          createServer: (context) => {
            const server = new McpServer({ name: 'slidev-studio', version: '1.0.0' })
            server.registerTool('echo_mode', {}, () => ({
              content: [{ type: 'text', text: String(context.allowWrite) }]
            }))
            return server
          }
        }),
      notify
    })
  })

  afterEach(async () => {
    await controller?.stop()
    await rm(dir, { recursive: true, force: true })
  })

  function rpc(url: string, token: string) {
    return fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream'
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'echo_mode' } })
    })
  }

  it('A3/A9: enables on demand, rotates credentials on the same port, and removes the endpoint on disable', async () => {
    await controller.apply({ ...settings, enabled: false })
    expect(controller.getStatus()).toMatchObject({ running: false })
    await expect(endpoint()).rejects.toMatchObject({ code: 'ENOENT' })
    await controller.apply(settings)
    const first = await endpoint()
    expect(await (await rpc(first.url, first.token)).json()).toMatchObject({ result: { content: [{ text: 'false' }] } })
    await controller.apply({ ...settings, allowWrite: true })
    expect(await (await rpc(first.url, first.token)).json()).toMatchObject({ result: { content: [{ text: 'true' }] } })
    await controller.rotateToken()
    const next = await endpoint()
    expect(next.url).toBe(first.url)
    expect(next.token).not.toBe(first.token)
    expect((await rpc(first.url, first.token)).status).toBe(401)
    expect((await rpc(next.url, next.token)).status).toBe(200)
    await controller.apply({ ...settings, enabled: false })
    expect(controller.getStatus()).toMatchObject({ running: false, lastCallAt: null })
    await expect(rpc(next.url, next.token)).rejects.toThrow()
    await expect(endpoint()).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('reports the most recent tool call without exposing any endpoint credentials', async () => {
    await controller.apply(settings)
    controller.recordCall()
    const { token } = await endpoint()
    expect(controller.getStatus()).toMatchObject({
      running: true,
      port: expect.any(Number),
      lastCallAt: expect.any(Number)
    })
    expect(notify).toHaveBeenLastCalledWith(controller.getStatus())
    expect(JSON.stringify(controller.getStatus())).not.toContain(token)
  })
})

it('resolves Node from absolute PATH entries and never falls back to Electron', async () => {
  const name = process.platform === 'win32' ? 'node.exe' : 'node'
  const dir = path.dirname(process.execPath)
  expect(await findMcpNode(['.', dir].join(path.delimiter))).toBe(path.join(dir, name))
  expect(await findMcpNode('')).toBe(name)
})

it('builds stdio configs with escaped paths and no port or token', () => {
  const config = buildMcpClientConfig({
    nodeExecutable: "/Users/Studio's App/bin/node",
    shim: '/Applications/Studio App/resources/mcp/shim.cjs',
    configDir: '/Users/test/.slidev-studio',
    platform: 'darwin'
  })
  expect(config.claude).toContain("Studio'\\''s App")
  expect(config.connection.command).toBe("/Users/Studio's App/bin/node")
  expect(config.codex).toContain(`command = "/Users/Studio's App/bin/node"`)
  expect(JSON.stringify(config)).not.toContain('ELECTRON_RUN_AS_NODE')
  expect(config.codex).toContain('[mcp_servers.slidev-studio]')
  expect(config.codex).toContain('args = ["/Applications/Studio App/resources/mcp/shim.cjs"]')
  expect(config.codex).toContain('SLIDEV_STUDIO_CONFIG_DIR = "/Users/test/.slidev-studio"')
  expect(JSON.stringify(config)).not.toMatch(/Bearer|endpoint\.json|47821/)
})
