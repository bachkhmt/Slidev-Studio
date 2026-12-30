import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest'
import path from 'path'
import os from 'os'
import fs from 'fs-extra'
import { EventEmitter } from 'events'
import { parse } from 'yaml'
import { DEFAULT_SETTINGS } from '../shared/settings'

const mocks = vi.hoisted(() => ({ execa: vi.fn(), command: vi.fn(), treeKill: vi.fn() }))
vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('execa', () => ({ execa: mocks.execa }))
vi.mock('tree-kill', () => ({ default: mocks.treeKill }))
vi.mock('../electron/services/compilerRuntime', () => ({ compilerRuntime: { command: mocks.command } }))
vi.mock('../electron/services/reportPandoc', async (load) => ({
  ...(await load<typeof import('../electron/services/reportPandoc')>()),
  pandocCommand: async () => 'pandoc'
}))
vi.mock('../electron/services/projectStore', () => ({
  projectStore: {
    getSettings: () => DEFAULT_SETTINGS,
    addProjectFromFolder: async (root: string) => {
      const manifest = await fs.readJson(path.join(root, 'studio-report.json'))
      return {
        id: 'report',
        kind: manifest.kind,
        path: root,
        name: path.basename(root),
        entryFiles: [manifest.mainFile]
      }
    }
  }
}))
import { ReportManager, reportBuildDir, reportEntry } from '../electron/services/reportManager'
import { Scaffolder } from '../electron/services/scaffolder'

let root: string
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-report-test-'))
  await fs.writeFile(path.join(root, 'main.tex'), '\\documentclass{article}\\begin{document}Report\\end{document}')
  mocks.command.mockResolvedValue('tectonic')
})
afterEach(async () => {
  vi.clearAllMocks()
  await fs.remove(root)
})

function fakeChild(run: () => Promise<{ exitCode: number }>) {
  const stdout = new EventEmitter(),
    stderr = new EventEmitter()
  return Object.assign(Promise.resolve().then(run), { stdout, stderr, pid: 12345 })
}

describe('report compiler', () => {
  it('converts BK Markdown through Pandoc and TeX while keeping generated sources out of the report folder', async () => {
    const input = path.join(root, 'report.md')
    const layout = path.join(root, 'layout.tex')
    await fs.writeFile(input, '# Sample')
    await fs.writeFile(layout, '$body$')
    mocks.execa.mockImplementation((command, args, options) =>
      fakeChild(async () => {
        if (command === 'pandoc') {
          expect(args).toContain('--sandbox')
          // Native realpath expands Windows 8.3 short names (RUNNER~1), as the compiler's paths do.
          expect(args).toContain(fs.realpathSync.native(input))
          expect(args).toContain(fs.realpathSync.native(layout))
          await fs.writeFile(args[args.indexOf('--output') + 1], 'rendered TeX from Markdown')
        } else {
          expect(args).toContain('--untrusted')
          expect(args.at(-1)).toBe('-')
          const chunks: Buffer[] = []
          for await (const chunk of options.input) chunks.push(chunk)
          expect(Buffer.concat(chunks).toString()).toBe('rendered TeX from Markdown')
          await fs.writeFile(path.join(args[args.indexOf('--outdir') + 1], 'texput.pdf'), '%PDF-1.7\ncompiled')
        }
        return { exitCode: 0 }
      })
    )
    const manager = new ReportManager()
    const result = await manager.compile('bk', root, 'report.md', 'pandoc-latex')
    expect(result.state, result.error).toBe('ready')
    expect(mocks.execa.mock.calls.map(([command]) => command)).toEqual(['pandoc', 'tectonic'])
    expect(await fs.readdir(path.join(root, '.studio-report'))).toEqual(['report.pdf'])
    expect(await fs.pathExists(path.join(root, 'report.tex'))).toBe(false)
  })

  it('keeps the previous BK PDF when cancelled during the Pandoc stage', async () => {
    await fs.writeFile(path.join(root, 'report.md'), '# Sample')
    await fs.writeFile(path.join(root, 'layout.tex'), '$body$')
    const manager = new ReportManager()
    const output = await manager.pdfPath(root, 'report.md')
    await fs.writeFile(output, '%PDF-1.7\nprevious report')

    let finish!: (result: { exitCode: number }) => void
    mocks.execa.mockImplementation(() =>
      Object.assign(new Promise((resolve) => { finish = resolve }), {
        stdout: new EventEmitter(), stderr: new EventEmitter(), pid: 12345
      })
    )
    mocks.treeKill.mockImplementation((_pid, _signal, callback) => {
      finish({ exitCode: 1 })
      callback()
    })
    const started = manager.compile('bk', root, 'report.md', 'pandoc-latex')
    await vi.waitFor(() => expect(mocks.execa.mock.calls[0]?.[0]).toBe('pandoc'))
    await manager.cancel('bk')
    expect((await started).state).toBe('cancelled')
    expect(mocks.execa).toHaveBeenCalledTimes(1)
    expect(await fs.readFile(output, 'utf8')).toBe('%PDF-1.7\nprevious report')
  })

  it('compiles in a dedicated job directory and publishes a verified PDF with shell escape disabled', async () => {
    mocks.execa.mockImplementation((_command, args) =>
      fakeChild(async () => {
        const output = args[args.indexOf('--outdir') + 1]
        await fs.writeFile(path.join(output, 'main.pdf'), '%PDF-1.7\ncompiled')
        return { exitCode: 0 }
      })
    )
    const manager = new ReportManager()
    const state = await manager.compile('r', root, 'main.tex')
    expect(state.state).toBe('ready')
    const [, args, options] = mocks.execa.mock.calls[0]
    expect(args).toContain('--untrusted')
    expect(args).toContain('--synctex')
    expect(options.env.TECTONIC_UNTRUSTED_MODE).toBe('1')
    expect(options.cwd).toBe(root)
    expect(await fs.readFile(await manager.pdfPath(root, 'main.tex'), 'utf8')).toContain('compiled')
    expect((await fs.readdir(path.join(root, '.studio-latex'))).filter((name) => name.startsWith('job-'))).toEqual([])
    expect(await fs.readFile(path.join(root, 'main.tex'), 'utf8')).toContain('Report')
  })
  it('never sweeps job-prefixed report outputs or their SyncTeX maps', async () => {
    const manager = new ReportManager()
    const pdf = await manager.pdfPath(root, 'job-final.tex')
    await fs.writeFile(pdf, '%PDF-previous')
    await fs.writeFile(pdf+'.sync','saved')
    mocks.execa.mockImplementation(()=>fakeChild(async()=>({exitCode:1})))
    await manager.compile('other',root,'main.tex')
    expect(await fs.readFile(pdf,'utf8')).toBe('%PDF-previous')
    expect(await fs.readFile(pdf+'.sync','utf8')).toBe('saved')
  })
  it('retains the last good PDF after a compiler failure', async () => {
    const manager = new ReportManager()
    const output = await manager.pdfPath(root, 'main.tex')
    await fs.writeFile(output, '%PDF-1.7\nprevious good report')
    mocks.execa.mockImplementation(() => fakeChild(async () => ({ exitCode: 1 })))
    expect((await manager.compile('r', root, 'main.tex')).state).toBe('error')
    expect(await fs.readFile(output, 'utf8')).toContain('previous good report')
  })
  it('warns when the PDF is missing characters and clears the warning after a clean compile', async () => {
    let log = ''
    mocks.execa.mockImplementation((_command, args) =>
      fakeChild(async () => {
        const output = args[args.indexOf('--outdir') + 1]
        await fs.writeFile(path.join(output, 'main.pdf'), '%PDF-1.7\ncompiled')
        await fs.writeFile(path.join(output, 'main.log'), log)
        return { exitCode: 0 }
      })
    )
    const manager = new ReportManager()
    log = [
      'Missing character: There is no ặ ("1EB7) in font ptmr8t!',
      'Missing character: There is no ặ ("1EB7) in font ptmb8t!',
      'Missing character: There is no ₫ in font ptmr8t!'
    ].join('\n')
    const incomplete = await manager.compile('one', root, 'main.tex')
    expect(incomplete.state).toBe('ready')
    expect(incomplete.warning).toContain('ặ ₫')
    log = 'Output written on main.xdv'
    expect((await manager.compile('one', root, 'main.tex')).warning).toBeUndefined()
  })

  it('cancels an active compile, rejects a duplicate job and waits for process exit', async () => {
    let finish!: (result: { exitCode: number }) => void
    mocks.execa.mockImplementation(() =>
      Object.assign(
        new Promise((resolve) => {
          finish = resolve
        }),
        {
          pid: 12345,
          stdout: new EventEmitter(),
          stderr: new EventEmitter()
        }
      )
    )
    mocks.treeKill.mockImplementation((_pid, _signal, callback) => {
      finish({ exitCode: 1 })
      callback()
    })
    const manager = new ReportManager()
    const started = manager.compile('r', root, 'main.tex')
    await vi.waitFor(() => expect(mocks.execa).toHaveBeenCalled())
    await expect(manager.compile('r', root, 'main.tex')).rejects.toThrow('đang được biên dịch')
    await manager.cancel('r')
    expect((await started).state).toBe('cancelled')
    expect(mocks.treeKill).toHaveBeenCalledWith(12345, 'SIGKILL', expect.any(Function))
  })
  it('rejects traversal, CLI option filenames and linked build folders', async () => {
    expect(() => reportEntry(root, '../outside.tex')).toThrow()
    expect(() => reportEntry(root, '-danger.tex')).toThrow()
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-report-outside-'))
    try {
      await fs.symlink(outside, path.join(root, '.studio-latex'), process.platform === 'win32' ? 'junction' : 'dir')
      await expect(reportBuildDir(root)).rejects.toThrow('không hợp lệ')
      await fs.unlink(path.join(root, '.studio-latex'))
      expect(await fs.readdir(outside)).toEqual([])
    } finally {
      await fs.remove(outside)
    }
  })
})

describe('report template', () => {
  it('scaffolds separate BK_style2 options with literal metadata and identical previews', async () => {
    const scaffolder = new Scaffolder()
    expect(scaffolder.listTemplates()).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'BK_style2_latex', kind: 'latex', name: 'BK_style2_latex' }),
      expect.objectContaining({ id: 'BK_style2_md', kind: 'markdown-report', name: 'BK_style2_md' })
    ]))
    expect(scaffolder.listTemplates().some((template) => template.id === 'BK_style2')).toBe(false)
    const fields = {
      targetDir: root,
      title: 'Tiêu đề [A] & 100% $x \\input{file}',
      author: 'TRƯƠNG THỊ YẾN'
    }
    const latex = await scaffolder.createProject({ ...fields, name: 'bk-latex', templateId: 'BK_style2_latex' })
    const md = await scaffolder.createProject({ ...fields, name: 'bk-md', templateId: 'BK_style2_md' })
    expect(mocks.execa).not.toHaveBeenCalled()
    expect(latex.entryFiles).toEqual(['main.tex'])
    expect(md.entryFiles).toEqual(['main.md'])
    expect(await fs.pathExists(path.join(latex.path, 'main.md'))).toBe(false)
    expect(await fs.pathExists(path.join(md.path, 'main.tex'))).toBe(false)
    const tex = await fs.readFile(path.join(latex.path, 'main.tex'), 'utf8')
    expect(tex).toContain('Tiêu đề [A] \\& 100\\% \\$x \\textbackslash{}input\\{file\\}')
    expect(tex).toContain('TRƯƠNG THỊ YẾN')
    expect(tex).not.toContain('{{REPORT_TITLE}}')
    const markdown = await fs.readFile(path.join(md.path, 'main.md'), 'utf8')
    const metadata = parse(markdown.split(/^---$/m)[1])
    expect(metadata['report-title']).toBe('Tiêu đề \\[A\\] \\& 100\\% \\$x \\\\input\\{file\\}')
    expect(metadata.students[0].name).toBe('TRƯƠNG THỊ YẾN')
    expect(markdown).toContain('[Figure placeholder]')
    expect(await fs.pathExists(path.join(md.path, 'layout.tex'))).toBe(true)
    const preview = await fs.readFile(path.join(md.path, 'template-preview.pdf'))
    expect(preview.subarray(0, 5).toString()).toBe('%PDF-')
    expect(await fs.readFile(path.join(latex.path, 'template-preview.pdf'))).toEqual(preview)
  })

  it('creates a Markdown report without a compiler, npm or TeX source', async () => {
    const project = await new Scaffolder().createProject({ name: 'md-report', targetDir: root, templateId: 'dl-assignment-markdown', title: 'AI: "Markdown" & $value', author: 'Nguyễn Văn A' })
    expect(mocks.execa).not.toHaveBeenCalled()
    const main = await fs.readFile(path.join(project.path, 'main.md'), 'utf8')
    expect(main).toContain('title: "AI: \\"Markdown\\" & $value"')
    expect(main).toContain('# Sample Section')
    expect(await fs.pathExists(path.join(project.path, 'main.tex'))).toBe(false)
    expect((await fs.readJson(path.join(project.path, 'studio-report.json'))).kind).toBe('markdown-report')
  })
  it('creates a report without running npm and escapes TeX metadata', async () => {
    const project = await new Scaffolder().createProject({
      name: 'my-report',
      targetDir: root,
      templateId: 'dl-assignment-report',
      title: 'Deep_Learning & 100% $value \\input{secret}',
      author: 'Nguyễn Văn A'
    })
    expect(project.kind).toBe('latex')
    expect(mocks.execa).not.toHaveBeenCalled()
    const main = await fs.readFile(path.join(project.path, 'main.tex'), 'utf8')
    expect(main).toContain('Deep\\_Learning \\& 100\\% \\$value \\textbackslash{}input\\{secret\\}')
    expect(main).toContain('Nguyễn Văn A')
    expect(main).not.toContain('{{REPORT_TITLE}}')
    expect(main).not.toContain('\\usepackage{minted}')
    expect(await fs.pathExists(path.join(project.path, 'image/hcmut.png'))).toBe(true)
    expect(await fs.pathExists(path.join(project.path, 'template-preview.pdf'))).toBe(true)
    expect((await fs.readJson(path.join(project.path, 'studio-report.json'))).mainFile).toBe('main.tex')
    expect(await fs.pathExists(path.join(project.path, 'node_modules'))).toBe(false)
    await expect(
      new Scaffolder().createProject({
        name: 'my-report',
        targetDir: root,
        templateId: 'dl-assignment-report',
        title: '',
        author: ''
      })
    ).rejects.toThrow('đã tồn tại')
  })
})
