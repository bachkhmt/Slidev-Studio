import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { publishEndpoint, removeEndpoint, tokenMatches } from '../electron/mcp/endpoint'

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mcp-endpoint-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('MCP endpoint file', () => {
  it('writes url, token, pid, instanceId and versions to <configDir>/mcp/endpoint.json', async () => {
    const endpoint = await publishEndpoint({ configDir: dir, port: 47999, appVersion: '1.2.3' })
    expect(endpoint.file).toBe(join(dir, 'mcp', 'endpoint.json'))
    const data = JSON.parse(await readFile(endpoint.file, 'utf8'))
    expect(data).toEqual({
      url: 'http://127.0.0.1:47999/mcp',
      healthUrl: 'http://127.0.0.1:47999/mcp/health',
      token: endpoint.token,
      instanceId: endpoint.instanceId,
      pid: process.pid,
      appVersion: '1.2.3',
      protocol: 1
    })
  })
  it('uses a fresh 256-bit token and instance id on every publish', async () => {
    const a = await publishEndpoint({ configDir: dir, port: 1, appVersion: 'x' })
    const b = await publishEndpoint({ configDir: dir, port: 1, appVersion: 'x' })
    expect(a.token).toMatch(/^[0-9a-f]{64}$/)
    expect(a.token).not.toBe(b.token)
    expect(a.instanceId).not.toBe(b.instanceId)
  })
  it.runIf(process.platform !== 'win32')('is readable by the owner only (0600)', async () => {
    const { file } = await publishEndpoint({ configDir: dir, port: 1, appVersion: 'x' })
    expect((await stat(file)).mode & 0o777).toBe(0o600)
  })
  it.runIf(process.platform !== 'win32')('tightens a pre-existing file that was world-readable', async () => {
    const { file } = await publishEndpoint({ configDir: dir, port: 1, appVersion: 'x' })
    await writeFile(file, '{}', { mode: 0o644 })
    await publishEndpoint({ configDir: dir, port: 1, appVersion: 'x' })
    expect((await stat(file)).mode & 0o777).toBe(0o600)
  })
  it('removeEndpoint only deletes the file this instance published', async () => {
    const old = await publishEndpoint({ configDir: dir, port: 1, appVersion: 'x' })
    const current = await publishEndpoint({ configDir: dir, port: 2, appVersion: 'x' })
    await removeEndpoint(old)
    expect(existsSync(current.file)).toBe(true)
    await removeEndpoint(current)
    expect(existsSync(current.file)).toBe(false)
    await expect(removeEndpoint(current)).resolves.toBeUndefined()
  })
})

describe('tokenMatches', () => {
  const token = 'a'.repeat(64)
  it('accepts exactly the token', () => {
    expect(tokenMatches(token, `Bearer ${token}`)).toBe(true)
  })
  it.each([
    ['missing header', undefined],
    ['empty', ''],
    ['no scheme', token],
    ['wrong scheme', `Basic ${token}`],
    ['wrong token', `Bearer ${'b'.repeat(64)}`],
    ['shorter token', `Bearer ${token.slice(1)}`],
    ['longer token', `Bearer ${token}a`],
    ['array header', [`Bearer ${token}`, `Bearer ${token}`]]
  ])('rejects %s', (_label, header) => {
    expect(tokenMatches(token, header as string | string[] | undefined)).toBe(false)
  })
  it('never matches while no token is set, even an empty bearer value', () => {
    expect(tokenMatches('', 'Bearer ')).toBe(false)
    expect(tokenMatches('', 'Bearer x')).toBe(false)
  })
})
