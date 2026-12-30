import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs-extra'
import os from 'os'
import path from 'path'
import { createHash } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { checkSlideMarkdown } from '../src/lib/markdownGuard'
import { parseSlideIndex } from '../src/lib/slideIndex'
import { buildSlideMap } from '../src/lib/slideMap'
import { locateSource } from '../src/lib/sourceLocator'
import { DocumentStore } from '../src/state/documentStore'
import { DEFAULT_SETTINGS } from '../shared/settings'
import { shouldIgnoreWatchedPath } from '../electron/ipc/fs.ipc'
import { markdownReportHtml } from '../electron/services/markdownReport'
import { pandocArgs, parsePandocVersion } from '../electron/services/reportPandoc'
import { parseReportErrorLocation, readReportPdf } from '../electron/services/reportManager'
import { validateSectionMarkdown } from '../electron/services/collabProject'
import { mergeCodexToml } from '../electron/mcp/providerInstaller'
import { buildMcpClientConfig } from '../electron/mcp/clientConfig'
import { createMcpHost } from '../electron/mcp/host'
import { createStudioServer } from '../electron/mcp/server'
import { validateSettingsImportFields } from '../electron/utils/settingsImportValidation'
import { deepMerge, sanitizeSettings } from '../electron/services/settingsSanitizer'
import { ProjectStore } from '../electron/services/projectStore'
import { ServerSlots } from '../electron/services/serverSlots'

const tempDirs: string[] = []
async function makeTemp(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.remove(dir).catch(() => {})))
})

describe('Slidev markdown guard, slide index, and source locator regressions', () => {
  it('does not pause autosave when slide bodies or the final slide contain colons or URLs', () => {
    const deck = [
      '---',
      'theme: default',
      'title: Demo',
      '---',
      '',
      '# Slide 1',
      '',
      'Note: This is ordinary prose with a colon.',
      'https://sli.dev/guide/',
      '',
      '---',
      'layout: center',
      '---',
      '',
      '# Slide 2',
      'Author: Nguyen Van A',
      '',
      '---',
      '',
      '# Last Slide',
      'References: Paper A, Paper B'
    ].join('\n')
    expect(checkSlideMarkdown(deck)).toEqual({ ok: true })
  })

  it('parses YAML lists and multiline scalars in per-slide frontmatter without shifting slide numbers', async () => {
    const deck = [
      '---',
      'theme: default',
      '---',
      '# Slide 1',
      '---',
      'layout: center',
      'tags:',
      '  - alpha',
      '  - beta',
      'info: |',
      '  multiline description',
      '---',
      '# Slide 2',
      '---',
      'src: /pages/part.md',
      '---'
    ].join('\n')
    const indexed = parseSlideIndex(deck, '/proj/slides.md')
    expect(indexed).toHaveLength(3)
    expect(indexed[1].no).toBe(2)
    expect(indexed[2].src).toBe('/pages/part.md')

    const map = await buildSlideMap('/proj/slides.md', async (file) => {
      if (file === '/proj/slides.md') return deck
      if (file === '/proj/pages/part.md') return '# Imported Slide'
      throw new Error(`missing ${file}`)
    })
    expect(map).toHaveLength(3)
    expect(map[2]).toMatchObject({ no: 3, file: '/proj/pages/part.md' })
    expect(map[2].missing).toBeUndefined()
  })

  it('ignores script/comment examples inside fenced code blocks and matches Slidev fence modifiers & aliases', () => {
    const deck = [
      '# Slide 1',
      '```html',
      '<script setup>',
      '<!-- unclosed inside code example',
      '```',
      '---',
      '# Slide 2',
      '',
      'Important target sentence',
      '',
      '```ts{1-2}',
      'const answer = 42 // [!code ++]',
      '```'
    ].join('\n')
    const slides = parseSlideIndex(deck, '/deck/slides.md')
    const textHit = locateSource(
      { slideNo: 2, clickedText: 'target', context: 'Important target sentence', occurrenceIndex: 0, kind: 'text' },
      slides[1],
      deck,
      '/deck/slides.md'
    )
    expect(textHit).toMatchObject({ line: 9, confidence: 'exact' })

    const codeHit = locateSource(
      {
        slideNo: 2,
        clickedText: 'answer',
        context: 'const answer = 42',
        occurrenceIndex: 0,
        kind: 'code',
        codeLang: 'typescript',
        codeLineText: 'const answer = 42',
        codeLine: 0
      },
      slides[1],
      deck,
      '/deck/slides.md'
    )
    expect(codeHit).toMatchObject({ line: 12, confidence: 'exact' })
  })
})

describe('Watcher, DocumentStore discard, and ServerSlots regressions', () => {
  it('ignores node_modules and atomic tmp files on Windows-style roots with POSIX chokidar paths', () => {
    expect(shouldIgnoreWatchedPath('C:\\Users\\me\\deck', 'C:/Users/me/deck/node_modules/pkg/index.js')).toBe(true)
    expect(shouldIgnoreWatchedPath('C:\\Users\\me\\deck', 'C:/Users/me/deck/.git/HEAD')).toBe(true)
    expect(
      shouldIgnoreWatchedPath(
        '/Users/me/dist/my-deck',
        '/Users/me/dist/my-deck/slides.md.12345678-1234-1234-1234-123456789abc.tmp'
      )
    ).toBe(true)
    // Ancestor folder named `dist` must NOT cause project files to be ignored.
    expect(shouldIgnoreWatchedPath('/Users/me/dist/my-deck', '/Users/me/dist/my-deck/slides.md')).toBe(false)
  })

  it('allows discarding dirty changes when the file was deleted externally instead of deadlocking close', async () => {
    const io = {
      readFile: vi.fn<() => Promise<string>>().mockResolvedValueOnce('# initial').mockRejectedValue(new Error('ENOENT')),
      writeFile: vi.fn(async () => {})
    }
    const store = new DocumentStore(io)
    store.configure({ ...DEFAULT_SETTINGS.editor, autoSave: 'off' })
    await store.load('/proj/notes.md')
    store.edit('/proj/notes.md', '# dirty draft')
    expect(await store.prepareClose('/proj', async () => 'discard')).toBe(true)
    expect(store.get('/proj/notes.md').revision).toBe(store.get('/proj/notes.md').savedRevision)
    store.reset()
  })

  it('tracks LRU slot leases and picks the oldest non-active background lease for eviction', async () => {
    let limit = 2
    const slots = new ServerSlots(() => limit)
    await slots.acquire('a:1', new AbortController().signal)
    await slots.acquire('b:1', new AbortController().signal)
    expect(slots.hasCapacity()).toBe(false)
    // Touching 'a:1' makes 'b:1' the least recently used candidate.
    slots.touch('a:1')
    expect(slots.oldestLeaseExcluding(new Set(['c']))).toBe('b:1')
    expect(slots.oldestLeaseExcluding(new Set(['c', 'b']))).toBe('a:1')
    // Raising the limit and calling refresh drains waiting acquirers.
    const ac = new AbortController()
    const waiting = slots.acquire('c:1', ac.signal)
    limit = 3
    slots.refresh()
    await expect(waiting).resolves.toBeUndefined()
  })
})

describe('Academic report renderer, Pandoc version, and error parser regressions', () => {
  it('supports Vietnamese & spaced image filenames, caption-only math, orphan Table: lines, currency prose, and null students', async () => {
    const root = await makeTemp('studio-md-regress-')
    await fs.copy('electron/templates/dl-assignment-markdown', root)
    await fs.copy(path.join(root, 'image', 'hcmut.png'), path.join(root, 'image', 'biểu đồ 1.png'))

    const md = [
      '---',
      'title: Báo cáo kiểm thử',
      'students:',
      '  - ',
      '  - name: Nguyễn Văn A',
      '    id: 2210001',
      '---',
      '# Giới thiệu',
      '',
      'Chi phí là $5 và $10 cho mỗi lượt.',
      '',
      'Table: Chú thích đứng lẻ với $E = mc^2$',
      '',
      'Đoạn văn quan trọng không được chui vào caption.',
      '',
      '| Cột A | Cột B |',
      '| --- | --- |',
      '| 1 | 2 |',
      '',
      '![Hình biểu đồ](<image/biểu đồ 1.png>)',
      '',
      '$$a^2 + b^2 = c^2$$'
    ].join('\n')

    const html = await markdownReportHtml(root, md)
    // Image with Vietnamese & spaces resolved into base64 data URI.
    expect(html).toContain('<b>Figure</b> 1: Hình biểu đồ')
    // Math only in caption/display still includes KaTeX stylesheet.
    expect(html).toContain('data:font/woff2;base64,')
    // Currency "$5 và $10" remains plain prose, not KaTeX.
    expect(html).toContain('Chi phí là $5 và $10 cho mỗi lượt.')
    // Orphan Table: caption did NOT swallow the intervening paragraph into <caption>.
    expect(html).not.toMatch(/<caption[^>]*>[\s\S]*Đoạn văn quan trọng/)
    expect(html).toContain('<p>Đoạn văn quan trọng không được chui vào caption.</p>')
  })

  it('selects --no-highlight for Pandoc < 3.8 and --syntax-highlighting=none for >= 3.8', () => {
    expect(parsePandocVersion('pandoc 3.6.4\nFeatures: +server')).toEqual([3, 6])
    expect(pandocArgs('in.md', 'layout.tex', 'out.tex', [3, 6])).toContain('--no-highlight')
    expect(pandocArgs('in.md', 'layout.tex', 'out.tex', [3, 8])).toContain('--syntax-highlighting=none')
  })

  it('parses Tectonic, TeX, and Pandoc error locations and does not create build dirs on readReportPdf', async () => {
    const root = await makeTemp('studio-report-read-')
    await fs.writeFile(path.join(root, 'main.tex'), '\\documentclass{article}')
    expect(await readReportPdf(root, 'main.tex')).toBeNull()
    expect(await fs.pathExists(path.join(root, '.studio-latex'))).toBe(false)

    expect(parseReportErrorLocation(['error: main.tex:42: Undefined control sequence.'], root, 'main.tex')).toEqual({
      file: path.resolve(root, 'main.tex'),
      line: 42,
      message: 'Undefined control sequence.'
    })
    expect(parseReportErrorLocation(['Error at "main.md" (line 17, column 4): unexpected token'], root, 'main.md')).toEqual({
      file: path.resolve(root, 'main.md'),
      line: 17,
      message: 'Error at "main.md" (line 17, column 4): unexpected token'
    })
  })
})

describe('Collaboration, MCP round-trip, Codex TOML, and Settings regressions', () => {
  it('accepts section files starting with --- slide body while rejecting global frontmatter keys', () => {
    expect(() => validateSectionMarkdown('---\n# Slide 1\n\nHello world\n---\n# Slide 2\n')).not.toThrow()
    expect(() => validateSectionMarkdown('---\nlayout: center\n---\n# Slide 1\n')).not.toThrow()
    expect(() => validateSectionMarkdown('---\ntheme: seriph\n---\n# Slide 1\n')).toThrow(/theme/)
  })

  it('preserves [[array_of_tables]], quoted keys, and multiline arrays when merging Codex config.toml', () => {
    const existing = [
      'model = "o3"',
      '',
      '[mcp_servers.slidev-studio]',
      'command = "old"',
      'args = [',
      '  "old-shim.cjs"',
      ']',
      '',
      '[[skills]]',
      'name = "my-skill"',
      'path = "/tmp/skill"',
      '',
      '[projects."a]b"]',
      'trust_level = "trusted"'
    ].join('\n')
    const snippet = [
      '[mcp_servers.slidev-studio]',
      'command = "/usr/bin/node"',
      'args = ["/app/shim.cjs"]',
      '',
      '[mcp_servers.slidev-studio.env]',
      'SLIDEV_STUDIO_CONFIG_DIR = "/cfg"'
    ].join('\n')
    const merged = mergeCodexToml(existing, snippet, 'slidev-studio')
    expect(merged).toContain('[[skills]]')
    expect(merged).toContain('name = "my-skill"')
    expect(merged).toContain('[projects."a]b"]')
    expect(merged).toContain('command = "/usr/bin/node"')
    expect(merged).not.toContain('old-shim.cjs')
  })

  it('uses double quotes for Windows MCP CLI snippets so cmd.exe and PowerShell both accept spaces', () => {
    const cfg = buildMcpClientConfig({
      nodeExecutable: 'C:\\Program Files\\nodejs\\node.exe',
      shim: 'C:\\Program Files\\Slidev Studio\\resources\\mcp\\shim.cjs',
      configDir: 'C:\\Users\\Me\\.slidev-studio',
      platform: 'win32'
    })
    expect(cfg.claude).toContain('"C:\\Program Files\\nodejs\\node.exe"')
    expect(cfg.claude).not.toContain("'C:\\Program Files")
  })

  it('preserves per-slide frontmatter on read_slide -> update_slide round-trip', async () => {
    const root = await makeTemp('studio-mcp-rt-')
    const initial = '---\ntheme: default\n---\n\n# Slide 1\n\n---\nlayout: center\n---\n\n# Slide 2\n'
    await fs.writeFile(path.join(root, 'slides.md'), initial, 'utf8')
    const project = { id: 'p', name: 'P', kind: 'slidev' as const, path: root, entryFiles: ['slides.md'] }
    const host = createMcpHost({
      token: 'a'.repeat(64),
      instanceId: 'regress',
      createServer: () =>
        createStudioServer({ allowWrite: true }, '1.0.2', {
          projectStore: { getProjects: () => [project], getConfigDir: () => path.join(root, '.cfg') },
          processManager: { getStatus: () => null, getLogs: () => [], getCompileErrors: () => [] },
          userData: path.join(root, 'userData'),
          edits: {
            drafts: { isDirty: () => false, readDraft: async () => null, externalWrite: () => {} },
            writeFile: async (_r, file, content, beforeWrite) => {
              await beforeWrite()
              await fs.writeFile(file, content, 'utf8')
            }
          }
        })
    })
    const port = await host.listen(0)
    const client = new Client({ name: 'test', version: '1.0.0' })
    const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${'a'.repeat(64)}` } }
    })
    try {
      await client.connect(transport)
      const readRes = await client.callTool({ name: 'read_slide', arguments: { projectId: 'p', slideNo: 2 } })
      const slideData = JSON.parse((readRes.content as Array<{ text: string }>)[0].text)
      const nextContent = slideData.content.replace('# Slide 2', '# Slide 2 Updated')
      const updateRes = await client.callTool({
        name: 'update_slide',
        arguments: {
          projectId: 'p',
          slideNo: 2,
          content: nextContent,
          expectedHash: createHash('sha256').update(initial).digest('hex')
        }
      })
      expect(updateRes.isError).toBeFalsy()
      const written = await fs.readFile(path.join(root, 'slides.md'), 'utf8')
      expect(written).toContain('---\nlayout: center\n---\n\n# Slide 2 Updated\n')
      expect(written).not.toContain('---\n\nlayout: center')
      expect(parseSlideIndex(written, path.join(root, 'slides.md'))).toHaveLength(2)
    } finally {
      await client.close()
      await host.close()
    }
  })

  it('validates default project/export on import, clears optional fields via null, and guards sensitive server changes', async () => {
    const cfgDir = await makeTemp('studio-settings-regress-')
    const store = new ProjectStore(cfgDir)
    store.updateSettings({
      server: { remotePassword: 'secret' },
      export: { defaultOptions: { range: '1-3', timeout: 15000 } }
    })
    expect(store.getSettings().export.defaultOptions.range).toBe('1-3')

    // Clearing range & timeout via null must succeed (not be ignored by deepMerge).
    store.updateSettings({
      export: { defaultOptions: { range: null as any, timeout: null as any } }
    })
    expect(store.getSettings().export.defaultOptions.range).toBeUndefined()
    expect(store.getSettings().export.defaultOptions.timeout).toBeUndefined()

    // Re-importing exported default settings (outputDir: 'project/export', remotePassword: '') produces 0 warnings and keeps password.
    const exported = structuredClone(store.getSettings())
    exported.server.remotePassword = ''
    const preview = store.prepareSettingsImport(exported)
    expect(preview.warnings).toEqual([])
    expect(preview.settings.export.outputDir).toBe('project/export')
    expect(preview.settings.server.remotePassword).toBe('secret')

    // Legacy top-level nodePathOverride is stripped; bindMode: 'lan' flags changedSensitive; __proto__ is ignored.
    const hostile = JSON.parse(
      '{"__proto__":{"polluted":true},"nodePathOverride":"/bad","settingsVersion":2,"server":{"bindMode":"lan"}}'
    )
    const hostilePreview = store.prepareSettingsImport(hostile)
    expect(hostilePreview.changedSensitive).toBe(true)
    expect(hostilePreview.settings.system.nodePathOverride).toBe('')
    expect((hostilePreview.settings as any).polluted).toBeUndefined()

    // deepMerge rejects __proto__ and unknown keys; themeIdLight only accepts light themes.
    const merged = deepMerge(structuredClone(DEFAULT_SETTINGS), hostile)
    expect((merged as any).polluted).toBeUndefined()
    expect(sanitizeSettings({ ...structuredClone(DEFAULT_SETTINGS), appearance: { ...DEFAULT_SETTINGS.appearance, themeIdLight: 'dracula' } }, DEFAULT_SETTINGS).appearance.themeIdLight).toBe('academic-overleaf')
    expect(validateSettingsImportFields({ export: { outputDir: 'project/export' } }).warnings).toEqual([])
  })
})
