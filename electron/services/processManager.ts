import { ServerSlots } from './serverSlots'
import { execa, type ExecaChildProcess } from 'execa'
import treeKill from 'tree-kill'
import fs from 'fs-extra'
import path from 'path'
import os from 'os'
import { randomBytes } from 'crypto'
import { execFileSync } from 'child_process'
import { BrowserWindow } from 'electron'
import { portAllocator } from './portFinder'
import { waitForReady } from './waitForReady'
import { installQueue } from './installQueue'
import { pidRegistry } from './pidRegistry'
import { projectStore } from './projectStore'
import { buildEnv } from '../utils/env'
import { stripAnsi } from '../utils/stripAnsi'
import { onTextData } from '../utils/textStream'
import { diag } from '../utils/diag'
import { resolveSlidevRunner } from '../utils/slidevRunner'
import { CompileErrorAggregator, type CompileEvent } from './compileErrorParser'
import { checkThemeInstalled, isEngineCompatible, readTheme, themePackageName } from '../utils/themeResolver'
import { patchTwoslashFloatingVue } from '../utils/slidevCompatibility'
import { StartQueue } from './startQueue'

export type ProcessStatusType = 'idle' | 'queued' | 'installing' | 'starting' | 'running' | 'error' | 'stopped'
export interface PreviewStartOptions {
  force?: boolean
  allowInstall?: boolean
}
type CompileUpdate = { type: 'ok' | 'error'; seq: number; summary?: string }
const COMPILE_SETTLE_MS = 500
export interface ProcessLogLine {
  text: string
  type: 'stdout' | 'stderr'
  time: string
  seq: number
}

export interface ProcessInstance {
  projectId: string
  projectPath: string
  entryFile: string
  childProcess?: ExecaChildProcess
  installProcess?: ExecaChildProcess
  pid?: number
  port?: number
  url?: string
  lanUrl?: string
  status: ProcessStatusType
  logs: ProcessLogLine[]
  error?: string
  generation: number
  trust?: { approved: boolean; ignoreScripts: boolean }
  abortController: AbortController
}

type StartResult = { port: number; url: string; lanUrl?: string }
type ExitResult = { code: number | null; signal: NodeJS.Signals | null }

function waitForChildExit(child: ExecaChildProcess, timeoutMs: number): Promise<boolean> {
  if ((child.exitCode !== null && child.exitCode !== undefined) || child.signalCode) return Promise.resolve(true)
  return new Promise((resolve) => {
    let done = false
    const finish = (exited: boolean) => {
      if (done) return
      done = true
      clearTimeout(timer)
      void child.removeListener('exit', onExit)
      resolve(exited)
    }
    const onExit = () => finish(true)
    const timer = setTimeout(() => finish(false), timeoutMs)
    void child.once('exit', onExit)
  })
}

function sendTreeSignal(pid: number, signal: NodeJS.Signals): Promise<void> {
  return new Promise((resolve) => {
    treeKill(pid, signal, (error) => {
      if (error && (error as NodeJS.ErrnoException).code !== 'ESRCH') {
        diag('tree-signal-error', { pid, signal, message: error.message })
      }
      resolve()
    })
  })
}

export class ProcessManager {
  private slots = new ServerSlots(() => projectStore.getSettings().server.maxConcurrentServers)
  private idleTimers = new Map<string, NodeJS.Timeout>()
  private activeProjectId = ''
  private startQueue = new StartQueue()
  private instances = new Map<string, ProcessInstance>()
  private pendingStarts = new Map<string, { entryFile: string; promise: Promise<StartResult> }>()
  private windows: BrowserWindow[] = []
  private nextGeneration = 1
  private logFlushTimers = new Map<string, NodeJS.Timeout>()
  private pendingLogBatches = new Map<string, ProcessLogLine[]>()
  private logSequence = new Map<string, number>()
  private compileErrors = new Map<string, CompileErrorAggregator>()
  private compileBatches = new Map<string, { events: CompileEvent[]; timer: NodeJS.Timeout }>()
  private compileErrorActive = new Map<string, Extract<CompileEvent, { type: 'error' }>[]>()
  private compileUpdates = new Map<string, CompileUpdate>()
  private compileListeners = new Map<string, Set<(event: CompileUpdate) => void>>()
  private compileSequence = 0
  private pendingTrust = new Map<
    string,
    (result: { approved: boolean; ignoreScripts: boolean; choice: 'once' | 'remember' | 'cancel' }) => void
  >()

  public registerWindow(win: BrowserWindow): void {
    if (!this.windows.includes(win)) {
      this.windows.push(win)
      win.on('closed', () => {
        this.windows = this.windows.filter((window) => window !== win)
      })
    }
  }

  public setActiveProject(projectId: string): void {
    this.activeProjectId = projectId
    const activeInstance = projectId ? this.instances.get(projectId) : undefined
    if (activeInstance) this.slots.touch(`${projectId}:${activeInstance.generation}`)
    for (const timer of this.idleTimers.values()) clearTimeout(timer)
    this.idleTimers.clear()
    const minutes = projectStore.getSettings().server.idleStopMinutes
    if (!minutes) return
    for (const [id, instance] of this.instances)
      if (id !== projectId && instance.status === 'running') {
        const timer = setTimeout(() => {
          this.idleTimers.delete(id)
          if (id !== this.activeProjectId) void this.stop(id, 'background-idle')
        }, minutes * 60000)
        timer.unref()
        this.idleTimers.set(id, timer)
      }
  }

  public refreshSlotLimit(): void {
    this.slots.refresh()
  }

  private send(channel: string, payload: unknown): void {
    for (const win of this.windows) {
      if (!win.isDestroyed()) win.webContents.send(channel, payload)
    }
  }

  private emitStatus(instance: ProcessInstance): void {
    this.send('process:status-changed', {
      projectId: instance.projectId,
      status: instance.status,
      port: instance.port,
      url: instance.url,
      lanUrl: instance.lanUrl,
      error: instance.error
    })
  }

  private emitLog(projectId: string, rawText: string, type: 'stdout' | 'stderr' = 'stdout'): void {
    const text = stripAnsi(rawText).replace(/([?&]password=)[^\s&#]*/gi, '$1[redacted]').replace(/\r/g, '').trimEnd()
    if (!text.trim()) return
    const instance = this.instances.get(projectId)
    const seq = (this.logSequence.get(projectId) || 0) + 1
    this.logSequence.set(projectId, seq)
    const logItem: ProcessLogLine = { text, type, time: new Date().toLocaleTimeString(), seq }
    if (instance) {
      instance.logs.push(logItem)
      if (instance.logs.length > 1500) instance.logs.splice(0, instance.logs.length - 1500)
    }
    const batch = this.pendingLogBatches.get(projectId) || []
    batch.push(logItem)
    this.pendingLogBatches.set(projectId, batch)
    if (!this.logFlushTimers.has(projectId)) {
      const timer = setTimeout(() => this.flushLogs(projectId), 100)
      timer.unref?.()
      this.logFlushTimers.set(projectId, timer)
    }
  }

  private flushLogs(projectId: string): void {
    const timer = this.logFlushTimers.get(projectId)
    if (timer) clearTimeout(timer)
    this.logFlushTimers.delete(projectId)
    const lines = this.pendingLogBatches.get(projectId) || []
    this.pendingLogBatches.delete(projectId)
    if (lines.length) this.send('process:log-batch', { projectId, lines })
  }

  private settleCompile(projectId: string, instance: ProcessInstance, allowSuccess: boolean): void {
    if (this.instances.get(projectId) !== instance) return
    const batch = this.compileBatches.get(projectId)
    clearTimeout(batch?.timer)
    this.compileBatches.delete(projectId)
    const events = [...(batch?.events ?? []), ...(this.compileErrors.get(projectId)?.flush() ?? [])]
    const errors = events.filter((event) => event.type === 'error')
    const verdictError = errors.find((event) => event.file) ?? errors[0]
    for (const event of errors) {
      const open = this.compileErrorActive.get(projectId) ?? []
      const other = open.filter(({ file, line, slideNo }) =>
        file !== event.file || line !== event.line || slideNo !== event.slideNo
      )
      this.compileErrorActive.set(projectId, [...other.slice(-19), event])
      this.send('process:compile-error', { projectId, ...event, message: event.summary })
    }
    if (!verdictError) {
      if (!allowSuccess || !events.some((event) => event.type === 'ok')) return
      if (this.compileErrorActive.delete(projectId)) this.send('process:compile-ok', { projectId })
      instance.error = undefined
    }
    const seq = ++this.compileSequence
    const update: CompileUpdate = verdictError ? { type: 'error', seq, summary: verdictError.summary } : { type: 'ok', seq }
    this.compileUpdates.set(projectId, update)
    for (const listener of this.compileListeners.get(projectId) ?? []) listener(update)
  }

  public requestInstallTrust(
    projectId: string,
    command: string,
    signal?: AbortSignal
  ): Promise<{ approved: boolean; ignoreScripts: boolean }> {
    const project = projectStore.getProject(projectId)
    if (!project) return Promise.resolve({ approved: false, ignoreScripts: true })
    if (project.trusted !== false) return Promise.resolve({ approved: true, ignoreScripts: false })
    if (signal?.aborted) return Promise.resolve({ approved: false, ignoreScripts: true })
    const requestId = `${projectId}:${Date.now()}:${Math.random().toString(36).slice(2)}`
    return new Promise((resolve) => {
      const finish = (result: { approved: boolean; ignoreScripts: boolean }) => {
        this.pendingTrust.delete(requestId)
        this.send('process:trust-cancelled', { requestId })
        clearTimeout(timeout)
        signal?.removeEventListener('abort', onAbort)
        resolve(result)
      }
      const onAbort = () => finish({ approved: false, ignoreScripts: true })
      const timeout = setTimeout(() => finish({ approved: false, ignoreScripts: true }), 5 * 60 * 1000)
      this.pendingTrust.set(requestId, (result) => {
        finish({ approved: result.approved, ignoreScripts: result.ignoreScripts })
      })
      signal?.addEventListener('abort', onAbort, { once: true })
      this.send('process:needs-trust', { requestId, projectId, command })
    })
  }

  public confirmTrust(requestId: string, choice: 'once' | 'remember' | 'cancel', ignoreScripts = true): boolean {
    const resolve = this.pendingTrust.get(requestId)
    if (!resolve) return false
    this.pendingTrust.delete(requestId)
    const [projectId] = requestId.split(':')
    if (choice === 'remember' && projectId) projectStore.updateProject(projectId, { trusted: true })
    resolve({ approved: choice !== 'cancel', ignoreScripts, choice })
    return true
  }

  private async runInstall(
    projectId: string,
    instance: ProcessInstance,
    args: string[],
    description: string,
    trustCommand: string
  ): Promise<void> {
    const settings = projectStore.getSettings()
    const project = projectStore.getProject(projectId)
    let ignoreScripts = false
    if (project?.trusted === false) {
      const trust =
        instance.trust || (await this.requestInstallTrust(projectId, trustCommand, instance.abortController.signal))
      if (!trust.approved) throw new Error('Đã huỷ cài dependencies vì dự án chưa được xác nhận tin cậy.')
      ignoreScripts = trust.ignoreScripts
    }
    instance.status = 'installing'
    this.emitStatus(instance)
    await installQueue.run(
      `${projectId}:install`,
      async () => {
        if (instance.abortController.signal.aborted)
          throw Object.assign(new Error('Đã huỷ tác vụ cài đặt'), { code: 'STOPPED_BY_USER' })
        const installArgs = [
          ...args,
          ...(settings.server.registry && !args.includes('--registry') ? ['--registry', settings.server.registry] : []),
          ...(ignoreScripts ? ['--ignore-scripts'] : [])
        ]
        const child = execa(settings.server.packageManager, installArgs, {
          cwd: instance.projectPath,
          env: this.getEnv(),
          buffer: false,
          stdin: 'ignore',
          reject: false,
          signal: instance.abortController.signal
        })
        instance.installProcess = child
        instance.pid = child.pid
        void child.once('exit', () => {
          if (instance.installProcess === child) {
            instance.installProcess = undefined
            instance.pid = undefined
          }
        })
        onTextData(child.stdout, (text) => this.emitLog(projectId, text, 'stdout'))
        onTextData(child.stderr, (text) => this.emitLog(projectId, text, 'stderr'))
        const result = await child
        instance.installProcess = undefined
        instance.pid = undefined
        if (instance.abortController.signal.aborted)
          throw Object.assign(new Error('Đã huỷ tác vụ cài đặt'), { code: 'STOPPED_BY_USER' })
        if (result.exitCode !== 0) throw new Error(`${description} thất bại với mã lỗi ${result.exitCode}`)
      },
      instance.abortController.signal
    )
    this.emitLog(projectId, `[Slidev Studio] ${description} hoàn tất.`)
  }

  private packageAddArgs(packageManager: string, packageName: string): string[] {
    if (packageManager === 'pnpm') return ['add', '-D', packageName]
    if (packageManager === 'yarn') return ['add', '-D', packageName]
    if (packageManager === 'bun') return ['add', '-d', packageName]
    return ['install', '--save-dev', packageName]
  }

  private emitCompileLine(projectId: string, line: string, instance: ProcessInstance): void {
    if (this.instances.get(projectId) !== instance) return
    const aggregator = this.compileErrors.get(projectId)
    if (!aggregator) return
    const events = aggregator.push(line)
    if (!events.length && !aggregator.hasPendingError) return
    const batch = this.compileBatches.get(projectId)
    clearTimeout(batch?.timer)
    const timer = setTimeout(() => this.settleCompile(projectId, instance, true), COMPILE_SETTLE_MS)
    timer.unref()
    this.compileBatches.set(projectId, { events: [...(batch?.events ?? []), ...events], timer })
  }

  private async verifyTheme(projectId: string, instance: ProcessInstance, allowInstall: boolean): Promise<void> {
    const entryPath = path.join(instance.projectPath, instance.entryFile)
    const entryText = await fs.readFile(entryPath, 'utf8')
    const theme = readTheme(entryText)
    if (!theme) return
    const resolved = themePackageName(theme)
    let result = checkThemeInstalled(instance.projectPath, resolved)
    if (!result.ok && result.reason === 'path-missing')
      throw new Error(`Không tìm thấy theme theo đường dẫn ${resolved.kind === 'path' ? resolved.path : theme}.`)
    if (!result.ok && result.reason === 'missing') {
      if (!allowInstall || !projectStore.getSettings().server.autoInstallDeps) {
        throw new Error(
          `Theme ${resolved.kind === 'package' ? resolved.name : theme} chưa được cài. Hãy chạy lệnh cài package theme trong thư mục dự án.`
        )
      }
      const name = resolved.kind === 'package' ? resolved.name : theme
      const manager = projectStore.getSettings().server.packageManager
      const args = this.packageAddArgs(manager, name)
      this.emitLog(projectId, `[Slidev Studio] Theme ${name} chưa cài, đang cài...`)
      await this.runInstall(projectId, instance, args, `Cài theme ${name}`, `${manager} ${args.join(' ')}`)
      result = checkThemeInstalled(instance.projectPath, resolved)
      if (!result.ok) throw new Error(`Không xác nhận được theme ${name} sau khi cài đặt.`)
    }
    const cliPath = path.join(instance.projectPath, 'node_modules', '@slidev', 'cli', 'package.json')
    const cliVersion = fs.existsSync(cliPath) ? String((await fs.readJson(cliPath)).version || '') : ''
    if (result.ok && !isEngineCompatible(result.engine, cliVersion)) {
      throw new Error(
        `Theme ${resolved.kind === 'package' ? resolved.name : theme}@${result.version || 'unknown'} yêu cầu Slidev ${result.engine}, đang cài CLI ${cliVersion || 'không xác định'}. Hãy nâng @slidev/cli hoặc ghim theme phiên bản cũ hơn.`
      )
    }
  }

  public getStatus(
    projectId: string
  ): Omit<ProcessInstance, 'childProcess' | 'installProcess' | 'abortController'> | null {
    const instance = this.instances.get(projectId)
    if (!instance) return null
    const { childProcess: _child, installProcess: _install, abortController: _abort, logs: _logs, ...status } = instance
    return { ...status, logs: [] }
  }

  public getLogs(projectId: string): ProcessLogLine[] {
    return [...(this.instances.get(projectId)?.logs || [])]
  }

  public getCompileErrors(projectId: string): Omit<Extract<CompileEvent, { type: 'error' }>, 'type' | 'raw' | 'column'>[] {
    return (this.compileErrorActive.get(projectId) ?? []).map(({ file, line, slideNo, summary }) => ({
      file, line, slideNo, summary
    }))
  }

  public captureCompileCheckpoint(projectId: string): number {
    const instance = this.instances.get(projectId)
    if (instance) this.settleCompile(projectId, instance, false)
    return this.compileUpdates.get(projectId)?.seq ?? 0
  }

  public waitForCompile(projectId: string, after: number, signal: AbortSignal): Promise<CompileUpdate> {
    if (signal.aborted) return Promise.reject(signal.reason)
    const latest = this.compileUpdates.get(projectId)
    if (latest && latest.seq > after) return Promise.resolve(latest)
    return new Promise((resolve, reject) => {
      const listeners = this.compileListeners.get(projectId) ?? new Set<(event: CompileUpdate) => void>()
      const settle = () => {
        signal.removeEventListener('abort', abort)
        listeners.delete(receive)
        if (listeners.size === 0) this.compileListeners.delete(projectId)
      }
      const abort = () => {
        settle()
        reject(signal.reason)
      }
      const receive = (update: CompileUpdate) => {
        if (update.seq <= after) return
        settle()
        resolve(update)
      }
      listeners.add(receive)
      this.compileListeners.set(projectId, listeners)
      signal.addEventListener('abort', abort, { once: true })
    })
  }

  public release(projectId: string): void {
    const instance = this.instances.get(projectId)
    if (instance?.pid || this.pendingStarts.has(projectId)) return
    this.instances.delete(projectId)
    clearTimeout(this.compileBatches.get(projectId)?.timer)
    this.compileBatches.delete(projectId)
    this.compileErrors.delete(projectId)
    this.compileErrorActive.delete(projectId)
    this.compileUpdates.delete(projectId)
    clearTimeout(this.logFlushTimers.get(projectId))
    this.logFlushTimers.delete(projectId)
    this.pendingLogBatches.delete(projectId)
    this.logSequence.delete(projectId)
  }

  public prioritize(projectId: string): void {
    this.startQueue.prioritize(projectId)
  }

  private getEnv(): NodeJS.ProcessEnv {
    return buildEnv(projectStore.getSettings())
  }

  public start(
    projectId: string,
    projectPath: string,
    entryFile: string,
    options: PreviewStartOptions = {}
  ): Promise<StartResult> {
    const pending = this.pendingStarts.get(projectId)
    if (pending) {
      if (!options.force && pending.entryFile === entryFile) return pending.promise
      // Abort the obsolete start immediately rather than waiting up to startupTimeoutMs.
      const replacement = this.stop(projectId, 'entry-change')
        .catch(() => false)
        .then(() => pending.promise.catch(() => undefined))
        .then(() => this.start(projectId, projectPath, entryFile, options))
      return replacement
    }

    const promise = this.startQueue.run(projectId, () => this.startInternal(projectId, projectPath, entryFile, options))
    this.pendingStarts.set(projectId, { entryFile, promise })
    const clear = () => {
      if (this.pendingStarts.get(projectId)?.promise === promise) this.pendingStarts.delete(projectId)
    }
    void promise.then(clear, clear)
    return promise
  }

  private async ensureSlotWithEviction(
    projectId: string,
    generation: number,
    signal: AbortSignal
  ): Promise<void> {
    const leaseId = `${projectId}:${generation}`
    if (!this.slots.hasCapacity()) {
      // Evict the least-recently-used non-active background server so opening new tabs
      // never deadlocks StartQueue against ServerSlots.
      const excluded = new Set<string>([projectId])
      if (this.activeProjectId) excluded.add(this.activeProjectId)
      const victimLease = this.slots.oldestLeaseExcluding(excluded)
      if (victimLease) {
        const victimId = victimLease.split(':')[0]
        const victim = this.instances.get(victimId)
        if (victim && victim.status === 'running') {
          this.emitLog(
            projectId,
            `[Slidev Studio] Đạt giới hạn ${projectStore.getSettings().server.maxConcurrentServers} server; tự động dừng dự án nền để khởi chạy dự án này.`
          )
          await this.stop(victimId, 'slot-eviction')
        }
      }
    }
    await this.slots.acquire(leaseId, signal)
  }

  private async startInternal(
    projectId: string,
    projectPath: string,
    entryFile: string,
    options: PreviewStartOptions = {}
  ): Promise<StartResult> {
    const existing = this.instances.get(projectId)
    if (
      !options.force &&
      existing?.status === 'running' &&
      existing.entryFile === entryFile &&
      existing.port &&
      existing.url
    ) {
      this.slots.touch(`${projectId}:${existing.generation}`)
      return { port: existing.port, url: existing.url, lanUrl: existing.lanUrl }
    }
    if (existing) {
      const stopped = await this.stop(projectId, 'restart-before-start')
      if (!stopped) throw new Error('Không thể dừng tiến trình Slidev cũ trước khi khởi chạy lại.')
    }

    const instance: ProcessInstance = {
      projectId,
      projectPath,
      entryFile,
      status: 'queued',
      logs: [],
      generation: this.nextGeneration++,
      abortController: new AbortController()
    }
    this.instances.set(projectId, instance)
    this.compileErrors.set(projectId, new CompileErrorAggregator())
    this.compileErrorActive.delete(projectId)
    const generation = instance.generation
    const portOwner = `${projectId}:${generation}`
    let acquiredPort: number | undefined
    const assertActiveGeneration = () => {
      if (instance.abortController.signal.aborted || this.instances.get(projectId) !== instance) {
        throw Object.assign(new Error('Đã huỷ khởi chạy Slidev'), { code: 'STOPPED_BY_USER' })
      }
    }
    this.emitStatus(instance)
    this.emitLog(projectId, `[Slidev Studio] Chuẩn bị khởi chạy slidev cho "${entryFile}"...`)
    diag('start', {
      projectId,
      projectPath,
      entryFile,
      generation,
      caller: new Error().stack?.split('\n').slice(2, 5).join('\n')
    })

    const settings = projectStore.getSettings()
    const server = settings.server
    try {
      await this.ensureSlotWithEviction(projectId, generation, instance.abortController.signal)
      assertActiveGeneration()
      instance.trust = await this.requestInstallTrust(
        projectId,
        `Chạy Slidev: ${entryFile}${options.allowInstall === false ? '' : ' (cài dependencies nếu cần)'}`,
        instance.abortController.signal
      )
      assertActiveGeneration()
      if (!instance.trust.approved) throw new Error('Đã huỷ chạy dự án chưa tin cậy.')
      const localBin = path.join(
        projectPath,
        'node_modules',
        '.bin',
        process.platform === 'win32' ? 'slidev.cmd' : 'slidev'
      )
      const cliPackage = path.join(projectPath, 'node_modules', '@slidev', 'cli', 'package.json')
      const dependenciesInstalled = fs.existsSync(localBin) || fs.existsSync(cliPackage)
      if (!dependenciesInstalled) {
        if (options.allowInstall === false || !server.autoInstallDeps) {
          throw new Error(
            'Dự án chưa cài Slidev CLI. Bật tự động cài dependencies hoặc chạy package manager install rồi thử lại.'
          )
        }
        const queuedAhead = installQueue.pendingCount()
        if (queuedAhead)
          this.emitLog(
            projectId,
            `[Slidev Studio] Đang xếp hàng cài dependencies (còn ${queuedAhead} tác vụ phía trước)...`
          )
        else
          this.emitLog(
            projectId,
            `[Slidev Studio] Không tìm thấy Slidev trong node_modules. Đang chạy "${server.packageManager} install"...`
          )
        await this.runInstall(projectId, instance, ['install'], 'Cài dependencies', `${server.packageManager} install`)
      }

      assertActiveGeneration()
      await this.verifyTheme(projectId, instance, options.allowInstall !== false)
      assertActiveGeneration()

      const twoslashPatch = options.allowInstall === false ? undefined : patchTwoslashFloatingVue(projectPath)
      if (twoslashPatch === 'patched') {
        this.emitLog(projectId, '[Slidev Studio] Đã áp dụng bản vá tương thích FloatingVue cho Twoslash.')
      } else if (twoslashPatch === 'unsupported') {
        this.emitLog(
          projectId,
          '[Cảnh báo] Có phiên bản Twoslash không khớp bản vá tương thích FloatingVue của Studio.',
          'stderr'
        )
      }

      const runner = resolveSlidevRunner(projectPath)
      if (!runner) {
        throw new Error(
          'Không tìm thấy lệnh Slidev trong node_modules/.bin. Hãy cài lại dependencies của dự án; Studio không tự tải một bản CLI khác.'
        )
      }

      const preferredPort = projectStore.getProject(projectId)?.preferredPort || server.defaultPort
      const remotePassword = server.bindMode === 'lan' ? server.remotePassword || randomBytes(4).toString('hex') : ''

      let port = await portAllocator.acquire(preferredPort, server.portScanRange, server.strictPort, portOwner)
      acquiredPort = port
      instance.port = port
      let lastError: Error | undefined

      for (let attempt = 0; attempt < 3; attempt += 1) {
        assertActiveGeneration()
        instance.port = port
        acquiredPort = port
        instance.status = 'starting'
        instance.error = undefined
        this.emitStatus(instance)
        if (port !== preferredPort)
          this.emitLog(
            projectId,
            `[Cảnh báo] Cổng ưu tiên ${preferredPort} đang bận; dự án dùng cổng ${port}.`,
            'stderr'
          )
        this.emitLog(projectId, `[Slidev Studio] Đã giữ cổng ${port}. Đang khởi chạy tiến trình Slidev...`)

        const extraArgs = this.splitArgs(server.extraArgs)
        const hasLogLevel = extraArgs.some((arg) => arg === '--log' || arg.startsWith('--log='))
        const args = [
          ...runner.prefixArgs,
          ...extraArgs,
          ...(hasLogLevel ? [] : ['--log', 'info']),
          entryFile,
          '--port',
          String(port),
          ...(server.openExternalBrowser ? ['--open'] : []),
          ...(server.bindMode === 'lan' ? [`--remote=${remotePassword}`, '--bind=0.0.0.0'] : []),
          ...(options.force ? ['--force'] : [])
        ]
        this.emitLog(
          projectId,
          `[Slidev Studio] Thực thi: ${runner.command} ${args.map((arg) => (arg.startsWith('--remote=') ? '--remote=••••' : arg)).join(' ')}`
        )
        const child = execa(runner.command, args, {
          cwd: projectPath,
          env: this.getEnv(),
          detached: server.keepServersOnQuit,
          cleanup: !server.keepServersOnQuit,
          buffer: false,
          stdin: 'ignore',
          reject: false,
          signal: instance.abortController.signal
        })
        instance.childProcess = child
        instance.pid = child.pid
        const childPid = child.pid
        let output = ''
        let stdoutBuffer = ''
        let stderrBuffer = ''
        const consumeOutput = (type: 'stdout' | 'stderr', data: string): void => {
          const raw = type === 'stdout' ? `${stdoutBuffer}${data}` : `${stderrBuffer}${data}`
          const lines = raw.split(/\r?\n/)
          if (type === 'stdout') stdoutBuffer = lines.pop() || ''
          else stderrBuffer = lines.pop() || ''
          for (const rawLine of lines) {
            const line = stripAnsi(rawLine).replace(/([?&]password=)[^\s&#]*/gi, '$1[redacted]')
            this.emitCompileLine(projectId, line, instance)
            if (!line.trim()) continue
            output = `${output}${line}\n`.slice(-12000)
            this.emitLog(projectId, line, type)
          }
        }
        let exitedResolve!: (result: ExitResult) => void
        const exited = new Promise<ExitResult>((resolve) => {
          exitedResolve = resolve
        })
        onTextData(child.stdout, (text) => consumeOutput('stdout', text))
        onTextData(child.stderr, (text) => consumeOutput('stderr', text))
        void child.on('error', (error) => {
          exitedResolve({ code: 1, signal: null })
          lastError = error
        })
        void child.once('exit', (code, signal) => {
          if (stdoutBuffer.trim()) consumeOutput('stdout', '\n')
          if (stderrBuffer.trim()) consumeOutput('stderr', '\n')
          this.settleCompile(projectId, instance, false)
          exitedResolve({ code, signal })
          diag('child-exit', {
            projectId,
            pid: childPid,
            ppid: process.pid,
            pgid: server.keepServersOnQuit ? childPid : null,
            port,
            code,
            signal,
            generation
          })
          if (childPid) pidRegistry.remove(childPid)
          if (instance.childProcess === child) {
            instance.childProcess = undefined
            instance.pid = undefined
          }
          if (instance.port === port) {
            portAllocator.release(port, portOwner)
            instance.port = undefined
          }
          if (acquiredPort === port) acquiredPort = undefined
          const idleTimer = this.idleTimers.get(projectId)
          if (idleTimer && this.instances.get(projectId)?.generation === generation) {
            clearTimeout(idleTimer)
            this.idleTimers.delete(projectId)
          }
          const isCurrent = this.instances.get(projectId)?.generation === generation
          if (!isCurrent || instance.abortController.signal.aborted) return
          if (instance.status === 'running') {
            this.slots.release(`${projectId}:${generation}`)
            instance.status = code === 0 ? 'stopped' : 'error'
            instance.error = code === 0 ? undefined : `Tiến trình kết thúc với mã lỗi ${code} (${signal})`
            this.emitStatus(instance)
          }
          if (instance.status !== 'starting')
            this.emitLog(projectId, `[Slidev Studio] Tiến trình đã dừng (code: ${code}, signal: ${signal})`)
        })
        if (childPid) {
          pidRegistry.add({
            pid: childPid,
            projectId,
            port,
            appPid: process.pid,
            startedAt: new Date().toISOString(),
            cmdHint: runner.command
          })
        }

        try {
          await Promise.race([
            waitForReady(port, { signal: instance.abortController.signal, timeoutMs: server.startupTimeoutMs }),
            exited.then(({ code, signal }) => {
              const error = new Error(
                `Slidev đã thoát trước khi sẵn sàng (code: ${code}, signal: ${signal}). ${output.slice(-1500)}`
              )
              Object.assign(error, { code: 'PROCESS_EXITED' })
              throw error
            })
          ])
          if (generation !== instance.generation || instance.abortController.signal.aborted) {
            throw Object.assign(new Error('Đã huỷ khởi chạy Slidev'), { code: 'STOPPED_BY_USER' })
          }
          const previewOrigin = `http://localhost:${port}`
          instance.url = remotePassword ? `${previewOrigin}/?password=${encodeURIComponent(remotePassword)}` : previewOrigin
          instance.lanUrl = server.bindMode === 'lan' ? `http://${this.getLanHost()}:${port}` : undefined
          instance.status = 'running'
          instance.error = undefined
          this.emitStatus(instance)
          this.setActiveProject(this.activeProjectId)
          this.emitLog(projectId, `[Slidev Studio] Máy chủ đã sẵn sàng tại ${previewOrigin}`)
          return { port, url: instance.url, lanUrl: instance.lanUrl }
        } catch (error) {
          lastError = error as Error
          const portInUse = /port\s+\d+\s+is already in use/i.test(output)
          if (portInUse && !server.strictPort && attempt < 2 && !instance.abortController.signal.aborted) {
            this.emitLog(
              projectId,
              `[Slidev Studio] Cổng ${port} vừa bị tiến trình khác chiếm. Đang thử cổng kế tiếp...`,
              'stderr'
            )
            if (childPid) await sendTreeSignal(childPid, 'SIGTERM')
            await waitForChildExit(child, 3000)
            portAllocator.release(port, portOwner)
            instance.port = undefined
            acquiredPort = undefined
            port = await portAllocator.acquire(port + 1, Math.max(0, server.portScanRange - 1), false, portOwner)
            acquiredPort = port
            instance.port = port
            continue
          }
          if (childPid) {
            await sendTreeSignal(childPid, 'SIGTERM')
            if (!(await waitForChildExit(child, 3000))) {
              await sendTreeSignal(childPid, 'SIGKILL')
              await waitForChildExit(child, 2000)
            }
          }
          throw lastError
        }
      }
      throw lastError || new Error('Không thể khởi động Slidev.')
    } catch (error) {
      const err = error as Error & { code?: string }
      const child = instance.installProcess || instance.childProcess
      const pid = instance.pid
      if (child && pid) {
        await sendTreeSignal(pid, 'SIGTERM')
        if (!(await waitForChildExit(child, 3000))) {
          await sendTreeSignal(pid, 'SIGKILL')
          await waitForChildExit(child, 2000)
        }
        pidRegistry.remove(pid)
      }
      instance.childProcess = undefined
      instance.installProcess = undefined
      instance.pid = undefined
      if (acquiredPort !== undefined) portAllocator.release(acquiredPort, portOwner)
      if (instance.port !== undefined) portAllocator.release(instance.port, portOwner)
      acquiredPort = undefined
      instance.port = undefined
      if (generation === instance.generation && this.instances.get(projectId) === instance) {
        if (err.code === 'STOPPED_BY_USER' || instance.abortController.signal.aborted) {
          instance.status = 'stopped'
          instance.error = undefined
        } else {
          instance.status = 'error'
          instance.error = err.message || String(err)
          this.emitLog(projectId, `[Slidev Studio] ${instance.error}`, 'stderr')
        }
        this.emitStatus(instance)
      }
      this.slots.release(`${projectId}:${generation}`)
      throw err
    }
  }

  public async stop(projectId: string, reason = 'user'): Promise<boolean> {
    this.startQueue.cancel(projectId)
    const instance = this.instances.get(projectId)
    if (!instance) return true
    const pid = instance.pid
    diag('stop', {
      projectId,
      pid,
      ppid: process.pid,
      pgid: pid && projectStore.getSettings().server.keepServersOnQuit ? pid : null,
      port: instance.port,
      reason,
      caller: new Error().stack?.split('\n').slice(2, 6).join('\n')
    })
    instance.status = 'stopped'
    instance.error = undefined
    this.settleCompile(projectId, instance, false)
    this.compileErrors.delete(projectId)
    this.compileErrorActive.delete(projectId)
    instance.abortController.abort()
    this.emitStatus(instance)
    this.emitLog(projectId, `[Slidev Studio] Đang dừng tiến trình${pid ? ` (PID: ${pid})` : ''}...`)

    const child = instance.installProcess || instance.childProcess
    if (pid && child) {
      await sendTreeSignal(pid, 'SIGTERM')
      if (!(await waitForChildExit(child, 3000))) {
        await sendTreeSignal(pid, 'SIGKILL')
        if (!(await waitForChildExit(child, 5000))) {
          const message = `Không xác nhận được tiến trình ${pid} đã thoát sau SIGKILL.`
          instance.status = 'error'
          instance.error = message
          this.emitStatus(instance)
          this.emitLog(projectId, `[Slidev Studio] ${message}`, 'stderr')
          diag('stop-timeout', { projectId, pid, port: instance.port, reason })
          this.flushLogs(projectId)
          return false
        }
      }
    }
    if (instance.pid) pidRegistry.remove(instance.pid)
    if (instance.port !== undefined) portAllocator.release(instance.port, `${projectId}:${instance.generation}`)
    instance.childProcess = undefined
    instance.installProcess = undefined
    instance.pid = undefined
    instance.port = undefined
    instance.url = undefined
    instance.lanUrl = undefined
    instance.status = 'stopped'
    this.emitStatus(instance)
    this.slots.release(`${projectId}:${instance.generation}`)
    const idleTimer = this.idleTimers.get(projectId)
    if (idleTimer) clearTimeout(idleTimer)
    this.idleTimers.delete(projectId)
    this.emitLog(projectId, '[Slidev Studio] Đã dừng tiến trình an toàn.')
    this.flushLogs(projectId)
    return true
  }

  public async restart(projectId: string, projectPath: string, entryFile: string, options?: PreviewStartOptions): Promise<StartResult> {
    const previous = this.pendingStarts.get(projectId)
    const stopped = await this.stop(projectId, 'restart')
    if (!stopped) throw new Error('Không thể xác nhận máy chủ cũ đã dừng để khởi động lại.')
    if (previous) await previous.promise.catch(() => undefined)
    return this.start(projectId, projectPath, entryFile, options)
  }

  public async recompile(projectId: string, projectPath: string, entryFile: string): Promise<StartResult> {
    const previous = this.pendingStarts.get(projectId)
    const stopped = await this.stop(projectId, 'recompile')
    if (!stopped) throw new Error('Không thể xác nhận máy chủ cũ đã dừng để biên dịch lại.')
    if (previous) await previous.promise.catch(() => undefined)
    return this.start(projectId, projectPath, entryFile, { force: true })
  }

  private splitArgs(input: string): string[] {
    const matches = input.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) || []
    return matches.map((value) =>
      value.replace(
        /^(?:"([\s\S]*)"|'([\s\S]*)')$/,
        (_match, doubleQuoted, singleQuoted) => doubleQuoted ?? singleQuoted
      )
    )
  }

  private getLanHost(): string {
    for (const entries of Object.values(os.networkInterfaces())) {
      for (const entry of entries || []) if (entry.family === 'IPv4' && !entry.internal) return entry.address
    }
    return '127.0.0.1'
  }

  public async stopAll(): Promise<void> {
    for (const id of this.pendingStarts.keys()) this.startQueue.cancel(id)
    if (projectStore.getSettings().server.keepServersOnQuit) return
    await Promise.all([...this.instances.keys()].map((id) => this.stop(id, 'app-quit')))
    for (const projectId of [...this.logFlushTimers.keys()]) this.flushLogs(projectId)
    this.instances.clear()
  }

  public killAllSync(): void {
    if (projectStore.getSettings().server.keepServersOnQuit) return
    for (const instance of this.instances.values()) {
      instance.abortController.abort()
      if (instance.pid) {
        try {
          if (process.platform === 'win32')
            execFileSync('taskkill', ['/pid', String(instance.pid), '/T', '/F'], {
              windowsHide: true,
              stdio: 'ignore',
              timeout: 5000
            })
          else {
            try {
              execFileSync('pkill', ['-KILL', '-P', String(instance.pid)], { stdio: 'ignore', timeout: 2000 })
            } catch {
              /* No child processes or pkill unavailable */
            }
            process.kill(instance.pid, 'SIGKILL')
          }
        } catch {
          /* Best-effort on forced process exit. */
        }
      }
    }
  }
}

export const processManager = new ProcessManager()
