import path from 'path'
import { beginLatexBuild } from './latexCache'
import { latexHint, latexIssues, projectSource, saveSync } from './latexTools'
import { isSystemEngine, latexmkCommand, mirrorSourceDirs } from './latexEngine'
import type { CompileOptions, LatexEngine } from '../../shared/reports'
import { randomUUID } from 'crypto'
import { Readable } from 'stream'
import fs from 'fs-extra'
import { execa, type Options } from 'execa'
import { app } from 'electron'
import treeKill from 'tree-kill'
import type { ReportErrorLocation, ReportRenderer, ReportSnapshot } from '../../shared/reports'
import { compilerRuntime } from './compilerRuntime'
import { cachedPandocVersion, pandocArgs, pandocCommand } from './reportPandoc'
import { canonicalPath } from '../utils/path'
import { dataDir } from '../utils/dataDir'
import { onTextData } from '../utils/textStream'

export function parseReportErrorLocation(logs: string[], root: string, entry: string): ReportErrorLocation | undefined {
  for (let i = logs.length - 1; i >= 0; i--) {
    const line = logs[i]
    // Tectonic / TeX format: "error: main.tex:42: Undefined control sequence."
    const tectonic = line.match(/^error:\s+([^:\s][^:]*):(\d+):\s*(.+)$/i)
    let source = tectonic?.[1].replace(/^\.\//, '')
    // A sub-file may be named without ".tex", as \input wrote it.
    if (source && !/\.(tex|sty|cls|bib)$/i.test(source))
      source = fs.existsSync(path.resolve(root, source + '.tex')) ? source + '.tex' : undefined
    if (tectonic && source) {
      return {
        file: path.resolve(root, source),
        line: Number(tectonic[2]),
        message: tectonic[3].trim()
      }
    }
    // Pandoc error format: 'Error at "main.md" (line 12, column 5):' or '(line 12, column 5)'
    const pandoc = line.match(/\(line\s+(\d+),\s*column\s+\d+\)/i)
    if (pandoc) {
      return {
        file: path.resolve(root, entry),
        line: Number(pandoc[1]),
        message: line.trim()
      }
    }
    // Classic TeX line format: "l.42 \badcmd"
    const texLine = line.match(/^l\.(\d+)\s*(.*)$/)
    if (texLine) {
      const prevError = logs
        .slice(Math.max(0, i - 4), i)
        .reverse()
        .find((l) => /^!|error:/i.test(l))
      return {
        file: path.resolve(root, entry),
        line: Number(texLine[1]),
        message: (prevError || texLine[2] || line).replace(/^!\s*/, '').trim()
      }
    }
  }
  return undefined
}

export function reportEntry(root: string, entry: string): string {
  if (
    typeof entry !== 'string' ||
    !/^[^\\/]+\.(?:tex|md)$/i.test(entry) ||
    entry.includes('..') ||
    entry.startsWith('-')
  )
    throw new Error('File chính của báo cáo không hợp lệ.')
  const target = canonicalPath(path.join(root, entry))
  const relative = path.relative(canonicalPath(root), target)
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('File báo cáo nằm ngoài dự án.')
  return target
}

// Only Studio-owned build directories may receive compiler output.
export async function reportBuildDir(root: string, markdown = false, create = true): Promise<string> {
  const dir = path.join(root, markdown ? '.studio-report' : '.studio-latex')
  const stat = await fs.lstat(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined
    throw error
  })
  if (stat?.isSymbolicLink() || (stat && !stat.isDirectory())) throw new Error('Thư mục biên dịch không hợp lệ.')
  if (create) await fs.ensureDir(dir)
  return dir
}

export async function readReportPdf(root: string, entry: string, reference = false): Promise<Uint8Array | null> {
  reportEntry(root, entry)
  const file = reference
    ? path.join(root, 'template-preview.pdf')
    : path.join(
        await reportBuildDir(root, entry.toLowerCase().endsWith('.md'), false),
        `${path.basename(entry, path.extname(entry))}.pdf`
      )
  const relative = path.relative(canonicalPath(root), canonicalPath(file))
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('PDF nằm ngoài dự án.')
  const stat = await fs.stat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined
    throw error
  })
  if (!stat) return null
  if (stat.size > 50 * 1024 * 1024 || !stat.isFile()) throw new Error('Không thể mở PDF này.')
  const data = await fs.readFile(file)
  if (!data.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new Error('File không phải PDF hợp lệ.')
  return new Uint8Array(data)
}

// TeX drops characters that the font lacks and still exits with 0; only its log mentions them.
async function missingCharacters(log: string): Promise<string | undefined> {
  const text = await fs.readFile(log, 'utf8').catch(() => '')
  const missing = [...new Set([...text.matchAll(/Missing character: There is no (\S+)/g)].map((match) => match[1]))]
  if (!missing.length) return undefined
  const more = missing.length > 20 ? ` và ${missing.length - 20} ký tự khác` : ''
  return `PDF bị thiếu ký tự vì font không hỗ trợ: ${missing.slice(0, 20).join(' ')}${more}. Hãy đổi font trong mẫu LaTeX rồi biên dịch lại.`
}

export class ReportManager {
  private activeRoots = new Set<string>()
  private snapshots = new Map<string, ReportSnapshot>()
  private jobs = new Map<
    string,
    {
      stop?: () => Promise<void>
      controller: AbortController
      cancelled: boolean
      publishing: boolean
      done: Promise<ReportSnapshot>
    }
  >()
  private listeners = new Set<(snapshot: ReportSnapshot) => void>()
  subscribe(listener: (snapshot: ReportSnapshot) => void) {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  status(id: string): ReportSnapshot {
    return this.snapshots.get(id) || { projectId: id, state: 'idle', logs: [] }
  }
  private publish(id: string, patch: Partial<ReportSnapshot>) {
    const snapshot = { ...this.status(id), ...patch }
    this.snapshots.set(id, snapshot)
    for (const listener of this.listeners) listener(snapshot)
    return snapshot
  }
  async pdfPath(root: string, entry: string) {
    reportEntry(root, entry)
    return path.join(
      await reportBuildDir(root, entry.toLowerCase().endsWith('.md')),
      `${path.basename(entry, path.extname(entry))}.pdf`
    )
  }
  compile(
    id: string,
    root: string,
    entry: string,
    renderer?: ReportRenderer,
    engine: LatexEngine = 'tectonic',
    options: CompileOptions = {}
  ): Promise<ReportSnapshot> {
    const base = canonicalPath(root)
    if (this.jobs.has(id) || this.activeRoots.has(base))
      return Promise.reject(new Error('Báo cáo đang được biên dịch. Hãy chờ hoặc hủy tác vụ hiện tại.'))
    const job = {
      cancelled: false,
      controller: new AbortController(),
      stop: undefined as (() => Promise<void>) | undefined,
      publishing: false,
      done: undefined as unknown as Promise<ReportSnapshot>
    }
    this.activeRoots.add(base)
    this.jobs.set(id, job)
    this.publish(id, {
      state: 'compiling',
      entry,
      issues: [],
      hint: undefined,
      builtWith: this.status(id).entry === entry ? this.status(id).builtWith : undefined,
      buildMode: undefined,
      compiledAt: this.status(id).entry === entry ? this.status(id).compiledAt : undefined,
      error: undefined,
      errorLocation: undefined,
      warning: undefined,
      logs: ['Đang chuẩn bị biên dịch báo cáo…']
    })
    job.done = (async () => {
      let temp: string | undefined
      let cache: Awaited<ReturnType<typeof beginLatexBuild>> | undefined
      let builtWith = 'Tectonic'
      let activeTimeoutMessage = 'Biên dịch quá 10 phút. Kiểm tra mạng và nội dung rồi thử lại.'
      const run = async (
        command: string,
        args: string[],
        options: Options,
        failure: string,
        timeoutMessage: string,
        mode: 'tectonic' | 'pandoc' = 'tectonic'
      ) => {
        activeTimeoutMessage = timeoutMessage
        const { timeout, ...spawnOptions } = options
        const child = execa(command, args, {
          cwd: root,
          buffer: false,
          reject: false,
          windowsHide: true,
          ...spawnOptions
        })
        // Stop latexmk and its children together before the cache lock is released.
        let stopping: Promise<void> | undefined
        const stop = () =>
          (stopping ??= new Promise<void>((resolve) => {
            if (!child.pid) return resolve()
            treeKill(child.pid, 'SIGKILL', (error) => {
              if (error) child.kill('SIGKILL')
              resolve()
            })
          }))
        job.stop = stop
        let timedOut = false
        const timer = timeout
          ? setTimeout(() => {
              timedOut = true
              void stop()
            }, timeout)
          : undefined
        let stdoutBuf = ''
        let stderrBuf = ''
        const stderrLines: string[] = []
        const pushLines = (chunk: string, isStderr: boolean) => {
          const combined = (isStderr ? stderrBuf : stdoutBuf) + chunk.replace(/\r/g, '')
          const parts = combined.split('\n')
          const tail = parts.pop() || ''
          if (isStderr) stderrBuf = tail
          else stdoutBuf = tail
          const lines = parts.map((l) => l.trimEnd()).filter(Boolean)
          if (isStderr) stderrLines.push(...lines)
          if (lines.length) this.publish(id, { logs: [...this.status(id).logs, ...lines].slice(-300) })
        }
        onTextData(child.stdout, (text) => pushLines(text, false))
        onTextData(child.stderr, (text) => pushLines(text, true))
        try {
          const result = await child
          if (timedOut || result.timedOut) throw Object.assign(new Error(timeoutMessage), { timedOut: true })
          if (stdoutBuf.trim()) pushLines('\n', false)
          if (stderrBuf.trim()) pushLines('\n', true)
          if (!job.cancelled && result.exitCode !== 0) {
            const matched = this.status(id)
              .logs.filter((line) =>
                mode === 'pandoc'
                  ? /error|unknown option|could not|unexpected|invalid|failed/i.test(line)
                  : /error:|^!|^l\.\d+/i.test(line)
              )
              .slice(-4)
              .join('\n')
            const fallbackStderr = mode === 'pandoc' ? stderrLines.slice(-4).join('\n') : ''
            throw new Error(matched || fallbackStderr || failure)
          }
        } finally {
          clearTimeout(timer)
          job.stop = undefined
          await stopping
        }
      }
      let logFile: string | undefined
      const collectIssues = async (success = false) => {
        if (!logFile) return []
        const stat = await fs.lstat(logFile).catch(() => null)
        const extra =
          stat?.isFile() && stat.size < 4 * 1024 * 1024 ? await fs.readFile(logFile, 'utf8').catch(() => '') : ''
        // latexmk stdout includes provisional undefined references from earlier passes.
        // The final .log describes the PDF we actually publish.
        const lines = extra.split(/\r?\n/)
        return latexIssues(root, entry, success && cache && extra ? lines : [...this.status(id).logs, ...lines])
      }
      try {
        const input = reportEntry(root, entry)
        const markdown = entry.toLowerCase().endsWith('.md')
        const usePandoc = markdown && renderer === 'pandoc-latex'
        const buildDir = await reportBuildDir(root, markdown)
        temp = path.join(buildDir, `job-${randomUUID()}`)
        // Sweep orphaned job-* directories left over from earlier crashes before creating ours.
        const existingEntries = await fs.readdir(buildDir, { withFileTypes: true }).catch(() => [])
        await Promise.all(
          existingEntries
            .filter((item) => item.isDirectory() && /^job-[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(item.name))
            .map((item) => fs.remove(path.join(buildDir, item.name)).catch(() => {}))
        )
        await fs.mkdir(temp)
        if (job.cancelled) return this.publish(id, { state: 'cancelled' })
        const basename = path.basename(entry, path.extname(entry))
        if (!markdown) logFile = path.join(temp, basename + '.log')
        if (!markdown && isSystemEngine(engine)) {
          if (!options.installation) throw new Error('Hãy chọn bản TeX Live trước khi biên dịch.')
          cache = await beginLatexBuild(base, entry, engine, options.installation, !!options.clean)
          logFile = path.join(cache.dir, basename + '.log')
          await mirrorSourceDirs(root, cache.dir)
          if (job.cancelled) return this.publish(id, { state: 'cancelled' })
          const { binary, args, envPath, label } = latexmkCommand(engine, cache.dir, input, options.installation)
          builtWith = engine + ' · ' + label
          this.publish(id, {
            logs: [builtWith, cache.mode === 'clean' ? 'Biên dịch từ đầu' : 'Dùng lại bộ nhớ đệm latexmk']
          })
          await run(
            binary,
            args,
            { env: { ...process.env, PATH: envPath }, stdin: 'ignore', timeout: 600000 },
            'TeX Live không thể biên dịch. Hãy xem nhật ký.',
            'Biên dịch quá 10 phút.',
            'tectonic'
          )
        } else if (markdown && !usePandoc) {
          this.publish(id, { logs: ['Đang dàn trang Markdown và tạo PDF A4 bằng Electron…'] })
          const { markdownPdf } = await import('./markdownPdf')
          const bytes = await markdownPdf(root, input, temp, job.controller.signal)
          await fs.writeFile(path.join(temp, `${basename}.pdf`), bytes)
        } else {
          const command = await compilerRuntime.command()
          if (job.cancelled) return this.publish(id, { state: 'cancelled' })
          if (!command) throw new Error('Chưa có bộ biên dịch. Bấm “Cài bộ biên dịch” để thiết lập Tectonic.')
          let generatedBuffer: Buffer | undefined
          if (usePandoc) {
            const layout = reportEntry(root, 'layout.tex')
            const [sourceStat, layoutStat] = await Promise.all([fs.stat(input), fs.stat(layout)])
            if (
              !sourceStat.isFile() ||
              !layoutStat.isFile() ||
              sourceStat.size > 2 * 1024 * 1024 ||
              layoutStat.size > 2 * 1024 * 1024
            )
              throw new Error('Tệp Markdown hoặc layout.tex không hợp lệ hoặc lớn hơn 2 MB.')
            const pandoc = await pandocCommand()
            const version = cachedPandocVersion(pandoc)
            if (job.cancelled) return this.publish(id, { state: 'cancelled' })
            const generated = path.join(temp, 'report.tex')
            this.publish(id, { logs: ['Đang chuyển Markdown sang LaTeX bằng Pandoc…'] })
            await run(
              pandoc,
              pandocArgs(input, layout, generated, version),
              { stdin: 'ignore', timeout: 30000 },
              'Pandoc chưa chuyển được báo cáo. Hãy xem nhật ký hoặc kiểm tra phiên bản Pandoc.',
              'Pandoc quá thời gian 30 giây. Kiểm tra nội dung báo cáo rồi thử lại.',
              'pandoc'
            )
            if (job.cancelled) return this.publish(id, { state: 'cancelled' })
            generatedBuffer = await fs.readFile(generated)
          }
          // Keep cwd on the report so TeX resolves paths for the logo, figures and bibliography.
          await run(
            command,
            [
              '-X',
              'compile',
              '--untrusted',
              '--keep-logs',
              ...(markdown ? [] : ['--synctex']),
              '--outdir',
              temp,
              generatedBuffer ? '-' : input
            ],
            {
              env: {
                ...process.env,
                TECTONIC_UNTRUSTED_MODE: '1',
                TECTONIC_CACHE_DIR:
                  (!app.isPackaged && process.env.NODE_ENV === 'test' && process.env.SLIDEV_STUDIO_TEST_TEX_CACHE) ||
                  path.join(dataDir(), 'latex-cache')
              },
              ...(generatedBuffer ? { input: Readable.from([generatedBuffer]) } : { stdin: 'ignore' }),
              timeout: 600000
            },
            'Biên dịch không thành công. Xem nhật ký để tìm dòng cần sửa.',
            'Biên dịch quá 10 phút. Kiểm tra mạng và nội dung rồi thử lại.',
            'tectonic'
          )
        }
        if (job.cancelled) return this.publish(id, { state: 'cancelled' })
        const source = path.join(cache?.dir ?? temp, usePandoc ? 'texput.pdf' : `${basename}.pdf`)
        const stat = await fs.lstat(source)
        if (!stat.isFile() || stat.size < 5 || stat.size > 50 * 1024 * 1024)
          throw new Error('PDF đầu ra trống hoặc vượt giới hạn 50 MB.')
        const header = await fs.open(source, 'r')
        try {
          const bytes = Buffer.alloc(5)
          await fs.read(header, bytes, 0, 5, 0)
          if (!bytes.equals(Buffer.from('%PDF-'))) throw new Error('Bộ biên dịch không tạo PDF hợp lệ.')
        } finally {
          await fs.close(header)
        }
        const warning = await missingCharacters(source.replace(/\.pdf$/, '.log'))
        const output = await this.pdfPath(root, entry)
        // Do not follow a malicious destination symlink while replacing the old preview.
        if ((await fs.lstat(output).catch(() => undefined))?.isSymbolicLink())
          throw new Error('Đường dẫn PDF không hợp lệ.')
        const issues = await collectIssues(true)
        if (job.cancelled) return this.publish(id, { state: 'cancelled' })
        const staged = path.join(temp, path.basename(source))
        if (cache) {
          await fs.copyFile(source, staged, fs.constants.COPYFILE_EXCL)
        }
        if (job.cancelled) return this.publish(id, { state: 'cancelled' })
        job.publishing = true
        if (!markdown) await saveSync(staged, output, source).catch(() => {})
        await fs.rename(staged, output)
        await cache?.commit().catch(() => {})
        return this.publish(id, {
          state: 'ready',
          builtWith: markdown ? undefined : builtWith,
          buildMode: cache?.mode,
          issues,
          compiledAt: Date.now(),
          error: undefined,
          errorLocation: undefined,
          warning
        })
      } catch (error: any) {
        const issues = await collectIssues().catch(() => [])
        const first = issues.find((issue) => issue.severity === 'error' && issue.file && issue.line)
        const loc = first
          ? { file: first.file!, line: first.line!, message: first.message }
          : entry.endsWith('.md')
            ? parseReportErrorLocation(this.status(id).logs, root, entry)
            : undefined
        return this.publish(
          id,
          job.cancelled
            ? { state: 'cancelled', error: undefined, errorLocation: undefined }
            : {
                state: 'error',
                hint:
                  logFile && !error.timedOut
                    ? latexHint([...this.status(id).logs, ...issues.map((x) => x.message), error.message], engine)
                    : undefined,
                error: error.timedOut ? activeTimeoutMessage : first ? first.message : error.message,
                issues,
                errorLocation:
                  loc && (loc.file === path.join(root, entry) || projectSource(root, loc.file)) ? loc : undefined
              }
        )
      } finally {
        if (temp) await fs.remove(temp).catch(() => {})
        this.activeRoots.delete(base)
        this.jobs.delete(id)
      }
    })()
    return job.done
  }
  async cancel(id: string) {
    const job = this.jobs.get(id)
    if (!job) return
    if (job.publishing) {
      await job.done
      return
    }
    job.cancelled = true
    job.controller.abort()
    await job.stop?.()
    await job.done
  }
  async release(id: string) {
    await this.cancel(id)
    this.snapshots.delete(id)
  }
  async stopAll() {
    await Promise.all([...this.jobs.keys()].map((id) => this.cancel(id)))
  }
}
export const reportManager = new ReportManager()
