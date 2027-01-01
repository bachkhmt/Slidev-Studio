import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMcpHost } from '../electron/mcp/host'
import { createStudioServer } from '../electron/mcp/server'
import { parseSlideIndex } from '../src/lib/slideIndex'

const external = '# Included\n\nExternal slide\n'
const hash = (text: string) => createHash('sha256').update(text).digest('hex')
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
  let allowWrite: boolean
  let dirty: boolean
  let compileSeq: number
  let readTimeoutMs: number | undefined
  const getLogs = vi.fn()
  const onCall = vi.fn()
  const externalWrite = vi.fn()
  const launch = vi.fn()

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
    await symlink(
      path.join(base, 'other'),
      path.join(root, 'outside'),
      process.platform === 'win32' ? 'junction' : 'dir'
    )
    const project = { id: 'deck', name: 'Deck', path: root, entryFiles: ['slides.md'] }
    allowWrite = false
    dirty = false
    compileSeq = 11
    readTimeoutMs = undefined
    externalWrite.mockReset()
    launch.mockReset().mockResolvedValue({ port: 3030, url: 'http://127.0.0.1:3030' })
    getLogs.mockReset().mockReturnValue([{ text: '\x1b[31merror\x1b[0m', seq: 2, type: 'stderr', time: '12:00' }])
    host = createMcpHost({
      token: 'tool-test-token',
      instanceId: 'tools',
      createServer: () =>
        createStudioServer({ allowWrite }, '1.0.0', {
          projectStore: { getProjects: () => [project], getConfigDir: () => configDir },
          processManager: {
            getLogs,
            getStatus: () => ({ status: 'running', port: 3030, url: 'http://127.0.0.1:3030' }),
            getCompileErrors: () => [
              { summary: 'Invalid syntax', file: path.join(root, 'slides.md'), line: 3, slideNo: 2 }
            ],
            start: launch,
            restart: launch,
            captureCompileCheckpoint: () => compileSeq,
            waitForCompile: async (_id: string, after: number) => ({ type: 'ok', seq: after + 1 })
          },
          edits: {
            drafts: {
              isDirty: () => dirty,
              readDraft: async () => '# Draft',
              externalWrite
            },
            writeFile: async (_root: string, file: string, text: string, beforeWrite: () => Promise<void>) => {
              await beforeWrite()
              await writeFile(file, text)
            }
          },
          userData,
          onCall,
          readTimeoutMs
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

  it('lists the read tools and returns project and process data', async () => {
    const { tools } = await client.listTools()
    expect(tools.map(({ name }) => name).sort()).toEqual([
      'get_compile_errors',
      'get_logs',
      'get_status',
      'list_projects',
      'list_slides',
      'read_file',
      'read_slide',
      'restart_preview',
      'start_preview',
      'update_slide',
      'wait_for_compile',
      'write_file'
    ])
    expect((await call('list_projects')).value).toEqual([
      { id: 'deck', name: 'Deck', kind: 'slidev', path: root, entryFiles: ['slides.md'], status: 'running' }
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
      'outside/slides.md',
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
    for (const src of ['outside/slides.md', 'config/mcp/endpoint.json', path.join(root, 'included.md')]) {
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
    readTimeoutMs = 80
    getLogs.mockImplementationOnce(() => new Promise(() => {}))
    expect(await call('get_logs')).toMatchObject({ isError: true, value: { code: 'TIMEOUT' } })
    readTimeoutMs = undefined
    expect((await call('get_status')).value.status).toBe('running')
  })

  it('A6b: refuses every write or preview tool when allowWrite is false', async () => {
    const args = { slideNo: 2, path: 'slides.md', content: '# Refused', expectedHash: hash(deck) }
    for (const tool of ['update_slide', 'write_file', 'start_preview', 'restart_preview']) {
      expect(await call(tool, args)).toMatchObject({ isError: true, value: { code: 'WRITE_DISABLED' } })
    }
    expect(await readFile(path.join(root, 'slides.md'), 'utf8')).toBe(deck)
    expect(launch).not.toHaveBeenCalled()
  })

  it('A6: stale and dirty writes are refused; read results keep disk and draft separate', async () => {
    allowWrite = true
    expect(await call('update_slide', { slideNo: 2, content: '# Refused', expectedHash: hash('old') })).toMatchObject({
      isError: true,
      value: { code: 'STALE', diskHash: hash(deck) }
    })
    dirty = true
    expect(await call('update_slide', { slideNo: 2, content: '# Refused', expectedHash: hash(deck) })).toMatchObject({
      isError: true,
      value: { code: 'EDITOR_DIRTY' }
    })
    expect(await call('read_file', { path: 'slides.md' })).toMatchObject({
      value: { content: deck, diskHash: hash(deck), draft: '# Draft', draftHash: hash('# Draft') }
    })
    expect(await call('read_slide', { slideNo: 2 })).toMatchObject({
      value: { diskHash: hash(deck), draft: '# Draft', draftHash: hash('# Draft') }
    })
    expect(externalWrite).not.toHaveBeenCalled()
    expect(await readFile(path.join(root, 'slides.md'), 'utf8')).toBe(deck)
  })

  it('A6: replaces the slide and its frontmatter while preserving delimiters and neighbouring slides', async () => {
    const before =
      '---\r\ntheme: default\r\n---\r\n# One\r\n---\r\nlayout: center\r\n---\r\n# Two\r\n---\r\n# Three\r\n'
    const file = path.join(root, 'slides.md')
    await writeFile(file, before)
    allowWrite = true
    const result = await call('update_slide', {
      slideNo: 2,
      content: '---\nlayout: cover\n---\n# New Two\n',
      expectedHash: hash(before)
    })
    expect(result.isError, JSON.stringify(result.value)).toBe(false)
    expect(await readFile(file, 'utf8')).toBe(
      before.replace('layout: center', 'layout: cover').replace('# Two', '# New Two')
    )
    expect(externalWrite).toHaveBeenCalledWith(await realpath(file))
    expect(await call('wait_for_compile', { sinceSeq: 11 })).toMatchObject({ value: { type: 'ok', seq: 12 } })
  })

  it.each([
    { name: 'ordinary slide', body: '\n# Two\n\n', replacement: '# Updated', expected: '\n# Updated\n' },
    { name: 'empty slide', body: '\n', replacement: '# Updated', expected: '\n# Updated\n' },
    { name: 'cleared slide', body: '\n# Two\n\n', replacement: '', expected: '\n' },
    {
      name: 'frontmatter removed',
      body: 'layout: center\n---\n# Two\n',
      replacement: '# Updated',
      expected: '\n# Updated\n'
    }
  ])('A6: preserves Slidev delimiters before a src slide ($name)', async ({ body, replacement, expected }) => {
    const prefix = '---\ntheme: default\n---\n# One\n\n---\n'
    const suffix = '---\nsrc: ./included.md\n---\n'
    const before = prefix + body + suffix
    const file = path.join(root, 'slides.md')
    await writeFile(file, before)
    allowWrite = true
    const result = await call('update_slide', { slideNo: 2, content: replacement, expectedHash: hash(before) })
    expect(result.isError, JSON.stringify(result.value)).toBe(false)
    expect(await readFile(file, 'utf8')).toBe(prefix + expected + suffix)
    expect(await readFile(path.join(root, 'included.md'), 'utf8')).toBe(external)
  })

  it('A6: preserves the plain delimiter when updating the last slide', async () => {
    const prefix = '# One\n\n---\n'
    const before = prefix + '\n# Two\n'
    const file = path.join(root, 'slides.md')
    await writeFile(file, before)
    allowWrite = true
    expect(await call('update_slide', { slideNo: 2, content: '# Updated', expectedHash: hash(before) })).toMatchObject({
      isError: false
    })
    expect(await readFile(file, 'utf8')).toBe(prefix + '\n# Updated')
  })

  it('A6: edits a src target but not the deck and refuses to update slide 1', async () => {
    allowWrite = true
    const srcSlide = parseSlideIndex(deck, 'slides.md').length
    expect(await call('update_slide', { slideNo: 1, content: '# Nope', expectedHash: hash(deck) })).toMatchObject({
      isError: true,
      value: { code: 'HEADMATTER' }
    })
    expect(
      await call('update_slide', { slideNo: srcSlide, content: '# Updated\n', expectedHash: hash(external) })
    ).toMatchObject({ isError: false, value: { diskHash: hash('# Updated\n') } })
    expect(await readFile(path.join(root, 'slides.md'), 'utf8')).toBe(deck)
    expect(await readFile(path.join(root, 'included.md'), 'utf8')).toBe('# Updated\n')
  })

  it('A6/A4: exactly one parallel guarded write succeeds and write paths stay project-scoped', async () => {
    allowWrite = true
    expect(
      await call('write_file', { path: 'config/mcp/endpoint.json', content: 'no', expectedHash: hash('secret') })
    ).toMatchObject({ isError: true, value: { code: 'PATH_DENIED' } })
    const [a, b] = await Promise.all(
      ['first', 'second'].map((content) =>
        call('write_file', { path: 'included.md', content, expectedHash: hash(external) })
      )
    )
    expect([a.isError, b.isError].sort()).toEqual([false, true])
    expect(a.isError ? a.value.code : b.value.code).toBe('STALE')
    expect(await readFile(path.join(root, 'included.md'), 'utf8')).toBe(a.isError ? 'second' : 'first')
  })

  it('uses the registered preview entry and never invokes the process for a denied path', async () => {
    allowWrite = true
    expect(await call('start_preview', { entryFile: 'outside/slides.md' })).toMatchObject({
      isError: true,
      value: { code: 'PATH_DENIED' }
    })
    expect(launch).not.toHaveBeenCalled()
    expect(await call('restart_preview')).toMatchObject({ value: { status: 'running', port: 3030 } })
    expect(launch).toHaveBeenCalledWith('deck', root, 'slides.md', expect.objectContaining({ allowInstall: false }))
  })
})
