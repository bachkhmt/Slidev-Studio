import { taskRegistry, runTaskProcess } from '../services/taskRegistry'
import { processManager } from '../services/processManager'
import { ipcMain, BrowserWindow } from 'electron'
import { execa } from 'execa'
import os from 'os'
import path from 'path'
import fs from 'fs-extra'
import { createRequire } from 'node:module'
import { projectStore } from '../services/projectStore'
import { buildEnv } from '../utils/env'
import { assertInsideAllowedRoot, assertRegisteredProjectRoot } from '../utils/pathGuard'
import { canonicalPath, samePath } from '../utils/path'
import { installQueue } from '../services/installQueue'
import { resolveSlidevRunner } from '../utils/slidevRunner'

type ExportFormat = 'pdf' | 'png' | 'pptx' | 'pptx-editable' | 'md' | 'build'

interface ExportOptions {
  range?: string
  dark?: boolean
  withClicks?: boolean
  omitBackground?: boolean
  timeout?: number
  outputName?: string
  outputDir?: string
}

interface BatchExportResult {
  file: string
  success: boolean
  outputPath?: string
  error?: string
}

type PackageManager = 'npm' | 'pnpm' | 'yarn' | 'bun'

function getSlidevRunner(
  projectPath: string,
  _packageManager: PackageManager
): { command: string; prefixArgs: string[] } {
  const runner = resolveSlidevRunner(projectPath)
  if (runner) return runner
  throw new Error('Không tìm thấy Slidev CLI cục bộ. Hãy cài dependencies trong dự án trước khi xuất.')
}

function getInstallCommand(packageManager: PackageManager): { command: string; args: string[] } {
  switch (packageManager) {
    case 'pnpm':
      return { command: 'pnpm', args: ['add', '-D', 'playwright-chromium'] }
    case 'yarn':
      return { command: 'yarn', args: ['add', '-D', 'playwright-chromium'] }
    case 'bun':
      return { command: 'bun', args: ['add', '-d', 'playwright-chromium'] }
    default:
      return { command: 'npm', args: ['install', '-D', 'playwright-chromium'] }
  }
}

function safeOutputName(value: string | undefined, entryFile: string): string {
  const name = value?.trim() || `${path.basename(entryFile, path.extname(entryFile))}-export`
  if (name !== path.basename(name) || name === '.' || name === '..') {
    throw new Error('Tên file xuất chỉ được chứa tên tệp, không được chứa đường dẫn')
  }
  return name.replace(/\.(pdf|png|pptx|md)$/i, '')
}

function outputPathFor(format: ExportFormat, outputBase: string): string {
  switch (format) {
    case 'pdf':
      return `${outputBase}.pdf`
    case 'pptx':
    case 'pptx-editable':
      return `${outputBase}.pptx`
    case 'md':
      return `${outputBase}.md`
    case 'png':
      return outputBase
    case 'build':
      return path.dirname(outputBase)
  }
}

function resolveProjectOutputDir(projectPath: string, outputDir?: string, fallback = 'export'): string {
  if (!outputDir) return path.join(projectPath, fallback)
  if (outputDir === 'project/export') return path.join(projectPath, fallback === 'dist' ? 'dist' : 'export')
  if (path.isAbsolute(outputDir)) return path.resolve(outputDir)
  const relative = outputDir.startsWith('project/') ? outputDir.slice('project/'.length) : outputDir
  const resolved = path.resolve(projectPath, relative || fallback)
  const escaped = path.relative(path.resolve(projectPath), resolved)
  if (escaped === '..' || escaped.startsWith(`..${path.sep}`) || path.isAbsolute(escaped)) {
    throw new Error('Thư mục xuất tương đối phải nằm bên trong dự án')
  }
  return resolved
}

function validateOutputDestination(projectPath: string, entryFile: string, expectedOut: string): void {
  const resolvedProject = canonicalPath(projectPath)
  const resolvedOut = canonicalPath(expectedOut)
  const fsRoot = path.parse(resolvedOut).root
  const configDir = projectStore.getConfigDir?.()
  if (
    samePath(resolvedOut, fsRoot) ||
    samePath(resolvedOut, os.homedir()) ||
    (configDir && samePath(resolvedOut, configDir))
  ) {
    throw new Error('Không được xuất trực tiếp vào thư mục gốc hệ thống hoặc thư mục cấu hình')
  }
  const outputRelative = path.relative(resolvedOut, resolvedProject)
  if (
    !outputRelative ||
    (outputRelative !== '..' && !outputRelative.startsWith(`..${path.sep}`) && !path.isAbsolute(outputRelative)) ||
    samePath(resolvedOut, path.join(resolvedProject, entryFile))
  ) {
    throw new Error('Thư mục/tệp xuất không được ghi đè nguồn dự án')
  }
  // Only check protected project folders when the destination actually lies inside this project.
  const relFromProject = path.relative(resolvedProject, resolvedOut)
  const isInsideProject =
    relFromProject &&
    relFromProject !== '..' &&
    !relFromProject.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relFromProject)
  if (
    isInsideProject &&
    relFromProject
      .split(path.sep)
      .some((part) => ['.git', 'node_modules', 'setup', 'components', 'public'].includes(part))
  ) {
    throw new Error('Không được xuất đè lên tài nguyên dự án')
  }
}

function hasPlaywrightChromium(projectPath: string): { ok: boolean; cliPath?: string } {
  const pkgAnchor = path.join(projectPath, 'package.json')
  try {
    const req = createRequire(fs.existsSync(pkgAnchor) ? pkgAnchor : path.join(projectPath, 'index.js'))
    for (const pkg of ['playwright-chromium', 'playwright']) {
      try {
        const mod = req(pkg) as { chromium?: { executablePath?: () => string } }
        const execPath = mod?.chromium?.executablePath?.()
        if (execPath && fs.existsSync(execPath)) return { ok: true }
      } catch {
        // try next package
      }
    }
    try {
      const cliPath = req.resolve('playwright-core/cli.js')
      return { ok: false, cliPath }
    } catch {
      return { ok: false }
    }
  } catch {
    return { ok: false }
  }
}

export async function runSingleExport(
  projectPath: string,
  entryFile: string,
  format: ExportFormat,
  options: ExportOptions,
  emitLog: (message: string) => void,
  internalSnapshot = false,
  signal?: AbortSignal
): Promise<{ success: boolean; outputPath: string }> {
  if (!['pdf', 'png', 'pptx', 'pptx-editable', 'md', 'build'].includes(format))
    throw new Error('Định dạng xuất không hợp lệ')
  if (typeof entryFile !== 'string' || !/^[^\\/]+\.md$/i.test(entryFile) || entryFile.includes('..')) {
    throw new Error('File trình chiếu không hợp lệ')
  }
  if (!internalSnapshot) entryFile = path.basename(assertInsideAllowedRoot(path.join(projectPath, entryFile), 'read'))
  emitLog(`[Export] Bắt đầu xuất ${entryFile} sang ${format.toUpperCase()}...`)

  const env = buildEnv(projectStore.getSettings())
  const serverSettings = projectStore.getSettings().server
  const runner = getSlidevRunner(projectPath, serverSettings.packageManager)
  const cmd = runner.command
  const cliPrefix = runner.prefixArgs
  let args: string[]
  let expectedOut: string
  let dirToEnsure: string | undefined

  if (format === 'build') {
    const outDir = resolveProjectOutputDir(projectPath, options.outputDir, 'dist')
    expectedOut = options.outputName ? path.join(outDir, safeOutputName(options.outputName, entryFile)) : outDir
    validateOutputDestination(projectPath, entryFile, expectedOut)
    args = [
      ...cliPrefix,
      'build',
      entryFile,
      '--base',
      './',
      ...(options.outputName || options.outputDir ? ['--out', path.relative(projectPath, expectedOut)] : [])
    ]
  } else {
    const outDir = resolveProjectOutputDir(projectPath, options.outputDir)
    const outputBase = path.join(outDir, safeOutputName(options.outputName, entryFile))
    expectedOut = outputPathFor(format, outputBase)
    validateOutputDestination(projectPath, entryFile, expectedOut)
    dirToEnsure = outDir
    args = [...cliPrefix, 'export', entryFile, '--format', format, '--output', outputBase]

    if (options.range?.trim()) args.push('--range', options.range.trim())
    // Slidev 53's one-piece PDF print route does not filter the requested range.
    // Its per-slide route iterates the selected page numbers explicitly.
    if (format === 'pdf' && options.range?.trim()) args.push('--per-slide')
    if (options.dark) args.push('--dark')
    if (typeof options.withClicks === 'boolean') args.push('--with-clicks', String(options.withClicks))
    if (format === 'png' && options.omitBackground) args.push('--omit-background')
    if (Number.isFinite(options.timeout) && options.timeout && options.timeout > 0) {
      args.push('--timeout', String(Math.floor(options.timeout)))
    }
  }

  if (dirToEnsure) await fs.mkdirp(dirToEnsure)
  emitLog(`[Export] Thực thi: ${cmd} ${args.join(' ')}`)

  try {
    const result = await runTaskProcess(cmd, args, { cwd: projectPath, env }, signal, emitLog)
    if (result.exitCode !== 0) {
      const details = `${result.stderr || ''}\n${result.stdout || ''}`
      const upgradeHint = /unsupported exporting format/i.test(details)
        ? ' Hãy cập nhật @slidev/cli trong package.json của dự án rồi chạy npm install.'
        : ''
      throw new Error(`Export kết thúc với mã lỗi ${result.exitCode}.${upgradeHint}`)
    }

    emitLog(`[Export] Xuất thành công vào: ${expectedOut}`)
    return { success: true, outputPath: expectedOut }
  } catch (err: any) {
    emitLog(`[Export Lỗi] ${err.message}`)
    throw err
  }
}

export async function trustExport(projectPath: string, signal?: AbortSignal): Promise<{ ignoreScripts: boolean }> {
  const project = projectStore.getProjects().find((item) => samePath(item.path, projectPath))
  if (!project) throw new Error('Dự án chưa được đăng ký')
  const trust = await processManager.requestInstallTrust(
    project.id,
    'Xuất Slidev: chạy cấu hình, plugin và component của dự án',
    signal
  )
  if (!trust.approved) throw new Error('Đã huỷ xuất dự án chưa tin cậy')
  return trust
}

export function registerExportIpc(): void {
  ipcMain.handle('export:cancel', (event, root: string) =>
    taskRegistry.cancel(`export:${assertRegisteredProjectRoot(root)}`, event.sender.id)
  )
  ipcMain.handle(
    'export:run',
    async (event, projectPath: string, entryFile: string, format: ExportFormat, options: ExportOptions = {}) => {
      projectPath = assertRegisteredProjectRoot(projectPath)
      const win = BrowserWindow.fromWebContents(event.sender)
      const emitLog = (message: string): void => {
        if (win && !win.isDestroyed()) win.webContents.send('export:log', message)
      }
      return taskRegistry.run(`export:${projectPath}`, event.sender, async (signal) => {
        await trustExport(projectPath, signal)
        return runSingleExport(projectPath, entryFile, format, options || {}, emitLog, false, signal)
      })
    }
  )

  ipcMain.handle(
    'export:runBatch',
    async (
      event,
      projectPath: string,
      entryFiles: string[],
      format: ExportFormat,
      options: ExportOptions = {}
    ): Promise<BatchExportResult[]> => {
      projectPath = assertRegisteredProjectRoot(projectPath)
      const win = BrowserWindow.fromWebContents(event.sender)
      const emitLog = (message: string): void => {
        if (win && !win.isDestroyed()) win.webContents.send('export:log', message)
      }
      return taskRegistry.run(`export:${projectPath}`, event.sender, async (signal) => {
        await trustExport(projectPath, signal)
        const results: BatchExportResult[] = []

        for (let index = 0; index < entryFiles.length; index += 1) {
          if (signal.aborted) throw new Error('Đã huỷ tác vụ xuất')
          const file = entryFiles[index]
          if (win && !win.isDestroyed()) {
            win.webContents.send('export:batch-progress', {
              current: index + 1,
              total: entryFiles.length,
              file
            })
          }

          const entryStem = path.basename(file, path.extname(file))
          const outputName = options.outputName
            ? `${options.outputName}-${entryStem}`
            : format === 'build'
              ? entryStem
              : undefined
          try {
            const result = await runSingleExport(
              projectPath,
              file,
              format,
              { ...options, outputName },
              emitLog,
              false,
              signal
            )
            results.push({ file, success: true, outputPath: result.outputPath })
          } catch (err: any) {
            results.push({ file, success: false, error: err.message || String(err) })
          }
        }
        return results
      })
    }
  )

  ipcMain.handle('export:checkDeps', async (_event, projectPath: string): Promise<{ ok: boolean }> => {
    projectPath = assertRegisteredProjectRoot(projectPath)
    return { ok: hasPlaywrightChromium(projectPath).ok }
  })

  ipcMain.handle('export:installDeps', async (event, projectPath: string): Promise<{ success: boolean }> => {
    projectPath = assertRegisteredProjectRoot(projectPath)
    const win = BrowserWindow.fromWebContents(event.sender)
    const emitLog = (message: string): void => {
      if (win && !win.isDestroyed()) win.webContents.send('export:log', message)
    }

    emitLog('[Export] Đang cài playwright-chromium vào dự án...')
    const packageManager = projectStore.getSettings().server.packageManager
    const install = getInstallCommand(packageManager)
    const env = buildEnv(projectStore.getSettings())
    const result = await taskRegistry.run(`export:${projectPath}`, event.sender, async (signal) => {
      const trust = await trustExport(projectPath, signal)
      return installQueue.run(
        `export:${projectPath}`,
        async () => {
          const pkgResult = await runTaskProcess(
            install.command,
            [...install.args, ...(trust.ignoreScripts ? ['--ignore-scripts'] : [])],
            { cwd: projectPath, env },
            signal,
            emitLog
          )
          if (pkgResult.exitCode !== 0) return pkgResult
          const check = hasPlaywrightChromium(projectPath)
          if (!check.ok && check.cliPath) {
            emitLog('[Export] Đang tải trình duyệt Chromium cho Playwright...')
            return runTaskProcess(
              'node',
              [check.cliPath, 'install', 'chromium'],
              { cwd: projectPath, env },
              signal,
              emitLog
            )
          }
          return pkgResult
        },
        signal
      )
    })
    if (result.exitCode === 0 && !hasPlaywrightChromium(projectPath).ok) {
      throw new Error('Đã cài gói playwright-chromium nhưng chưa tìm thấy binary Chromium. Hãy thử cài lại hoặc bỏ --ignore-scripts.')
    }

    if (result.exitCode !== 0) {
      const message = `${packageManager} install thất bại với mã lỗi ${result.exitCode}`
      emitLog(`[Export Lỗi] ${message}`)
      throw new Error(message)
    }

    emitLog('[Export] Đã cài playwright-chromium thành công.')
    return { success: true }
  })

  // Node & Git environment checks
  ipcMain.handle('env:checkNode', async () => {
    try {
      const res = await execa('node', ['--version'], { env: buildEnv(projectStore.getSettings()) })
      return { ok: true, version: res.stdout.trim() }
    } catch {
      return { ok: false }
    }
  })

  ipcMain.handle('env:checkGit', async () => {
    try {
      const res = await execa('git', ['--version'], { env: buildEnv(projectStore.getSettings()) })
      return { ok: true, version: res.stdout.trim() }
    } catch {
      return { ok: false }
    }
  })
}
