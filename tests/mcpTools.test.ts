import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMcpHost } from '../electron/mcp/host'
import { createStudioServer } from '../electron/mcp/server'
import { parseSlideIndex } from '../src/lib/slideIndex'

const external = '# Included\n\nExternal slide\n'
const deck = [
  '# First',
  ...Array.from({ length: 99 }, (_, i) => `---\n\n# Slide ${i + 2}\n\n${'Slide body '.repeat(95)}`),
  '---\nsrc: ./included.md\n---'
].join('\n')

describe('MCP read tools over the SDK', () => {
  let base: string
  let root: string
  let host: ReturnType<typeof createMcpHost>
  let client: Client
  const getLogs = vi.fn()
  const onCall = vi.fn()

  beforeEach(async () => {
    base = await mkdtemp(path.join(tmpdir(), 'studio-mcp-tools-'))
    root = path.join(base, 'project')
    const configDir = path.join(root, 'config')
    const userData = path.join(root, 'userData')
    await Promise.all(
      [root, path.join(configDir, 'mcp'), userData, path.join(root, '.git'), path.join(base, 'other')].map((dir) =>
        mkdir(dir, { recursive: true })
      )
    )
    await Promise.all([
      writeFile(path.join(root, 'slides.md'), deck),
      writeFile(path.join(root, 'included.md'), external),
      writeFile(path.join(root, 'binary.txt'), Buffer.from([0, 255])),
      writeFile(path.join(root, '.env.local'), 'secret'),
      writeFile(path.join(root, '.git', 'config'), 'secret'),
      writeFile(path.join(configDir, 'mcp', 'endpoint.json'), 'secret'),
      writeFile(path.join(userData, 'settings.json'), 'secret'),
      writeFile(path.join(base, 'other', 'slides.md'), 'secret')
    ])
    await symlink(path.join(base, 'other', 'slides.md'), path.join(root, 'outside.md'))
    const project = { id: 'deck', name: 'Deck', path: root, entryFiles: ['slides.md'] }
    getLogs.mockReset().mockReturnValue([{ text: '\x1b[31merror\x1b[0m', seq: 2, type: 'stderr', time: '12:00' }])
    host = createMcpHost({
      token: 'tool-test-token',
      instanceId: 'tools',
      createServer: () =>
        createStudioServer({ allowWrite: false }, '1.0.0', {
          projectStore: { getProjects: () => [project], getConfigDir: () => configDir },
          processManager: {
            getLogs,
            getStatus: () => ({ status: 'running', port: 3030, url: 'http://127.0.0.1:3030' }),
            getCompileErrors: () => [
              { summary: 'Invalid syntax', file: path.join(root, 'slides.md'), line: 3, slideNo: 2 }
            ]
          },
          userData,
          onCall,
          readTimeoutMs: 80
        })
    })
    const port = await host.listen(0)
    client = new Client({ name: 'mcp-tools-test', version: '1.0.0' })
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
        requestInit: { headers: { Authorization: 'Bearer tool-test-token' } }
      })
    )
  })

  afterEach(async () => {
    await client?.close()
    await host?.close()
    await rm(base, { recursive: true, force: true })
  })

  async function call(name: string, args: Record<string, unknown> = {}) {
    const result = await client.callTool({ name, arguments: { projectId: 'deck', ...args } })
    const [content] = result.content as Array<{ text: string }>
    return { isError: result.isError === true, value: JSON.parse(content.text) }
  }

  it('lists the seven read tools and returns project and process data', async () => {
    const { tools } = await client.listTools()
    expect(tools.map(({ name }) => name).sort()).toEqual([
      'get_compile_errors',
      'get_logs',
      'get_status',
      'list_projects',
      'list_slides',
      'read_file',
      'read_slide'
    ])
    expect((await call('list_projects')).value).toEqual([
      { id: 'deck', name: 'Deck', path: root, entryFiles: ['slides.md'], status: 'running' }
    ])
    expect((await call('get_status')).value).toEqual({ status: 'running', port: 3030, url: 'http://127.0.0.1:3030' })
    expect((await call('get_compile_errors')).value).toEqual([
      { summary: 'Invalid syntax', file: 'slides.md', line: 3, slideNo: 2 }
    ])
    expect((await call('get_logs', { sinceSeq: 1, limit: 1 })).value).toEqual([
      { text: 'error', seq: 2, type: 'stderr', time: '12:00' }
    ])
    expect((await call('get_logs', { sinceSeq: 2 })).value).toEqual([])
    expect(onCall).toHaveBeenCalledWith('get_logs', 'deck', expect.any(Number), true)
  })

  it('A4: rejects protected files, invalid paths, and indirect src access', async () => {
    const denied = [
      '..',
      'sub/../slides.md',
      '../other/slides.md',
      path.join(root, 'slides.md'),
      'outside.md',
      '.git/config',
      '.env.local',
      'config/mcp/endpoint.json',
      'userData/settings.json'
    ]
    for (const file of denied) {
      expect(await call('read_file', { path: file })).toMatchObject({ isError: true, value: { code: 'PATH_DENIED' } })
      expect(await call('list_slides', { entryFile: file })).toMatchObject({
        isError: true,
        value: { code: 'PATH_DENIED' }
      })
      expect(await call('read_slide', { entryFile: file, slideNo: 1 })).toMatchObject({
        isError: true,
        value: { code: 'PATH_DENIED' }
      })
    }
    for (const src of ['outside.md', 'config/mcp/endpoint.json', path.join(root, 'included.md')]) {
      await writeFile(path.join(root, 'slides.md'), `# First\n---\nsrc: ${src}\n---\n`)
      expect(await call('list_slides')).toMatchObject({ isError: true, value: { code: 'PATH_DENIED' } })
      expect(await call('read_slide', { slideNo: 2 })).toMatchObject({ isError: true, value: { code: 'PATH_DENIED' } })
    }
    expect(await call('read_file', { path: 'binary.txt' })).toMatchObject({
      isError: true,
      value: { code: 'BINARY_FILE' }
    })
  })

  it('A5: indexes a benchmark-sized deck using the shared parser and follows src', async () => {
    const slides = (await call('list_slides')).value
    const expected = parseSlideIndex(deck, path.join(root, 'slides.md'))
    expect(slides.slice(0, -1)).toEqual(
      expected.slice(0, -1).map(({ no, startLine, endLine }) => ({
        no,
        startLine,
        endLine,
        file: 'slides.md',
        title: no === 1 ? 'First' : `Slide ${no}`
      }))
    )
    expect(slides.at(-1)).toEqual({
      no: expected.length,
      file: 'included.md',
      startLine: 1,
      endLine: 4,
      title: 'Included'
    })
    expect((await call('read_slide', { slideNo: expected.length })).value).toMatchObject({
      content: external,
      diskHash: createHash('sha256').update(external).digest('hex'),
      file: 'included.md'
    })
    expect((await call('read_slide', { slideNo: 2 })).value).toMatchObject({
      diskHash: createHash('sha256').update(deck).digest('hex'),
      file: 'slides.md'
    })
  })

  it('A6b: returns a coded timeout and still serves the next tool call', async () => {
    getLogs.mockImplementationOnce(() => new Promise(() => {}))
    expect(await call('get_logs')).toMatchObject({ isError: true, value: { code: 'TIMEOUT' } })
    expect((await call('get_status')).value.status).toBe('running')
  })
})
