import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'events'
import fs from 'fs-extra'
import path from 'path'
import os from 'os'
import { DEFAULT_SETTINGS } from '../shared/settings'
const mocks = vi.hoisted(() => ({
  execa: vi.fn(),
  kill: vi.fn(),
  acquire: vi.fn(),
  release: vi.fn(),
  ready: vi.fn(),
  getSettings: vi.fn(),
  getProject: vi.fn(),
  updateProject: vi.fn()
}))
vi.mock('electron', () => ({ BrowserWindow: class {} }))
vi.mock('execa', () => ({ execa: mocks.execa }))
vi.mock('tree-kill', () => ({ default: mocks.kill }))
vi.mock('../electron/services/projectStore', () => ({
  projectStore: { getSettings: mocks.getSettings, getProject: mocks.getProject, updateProject: mocks.updateProject }
}))
vi.mock('../electron/services/portFinder', () => ({
  portAllocator: { acquire: mocks.acquire, release: mocks.release }
}))
vi.mock('../electron/services/waitForReady', () => ({ waitForReady: mocks.ready }))
vi.mock('../electron/services/pidRegistry', () => ({ pidRegistry: { add: vi.fn(), remove: vi.fn() } }))
vi.mock('../electron/utils/slidevRunner', () => ({
  resolveSlidevRunner: () => ({ command: 'node', prefixArgs: ['slidev.mjs'] })
}))
vi.mock('../electron/utils/diag', () => ({ diag: vi.fn() }))
import { ProcessManager } from '../electron/services/processManager'
type Child = EventEmitter & { pid: number; exitCode: number | null; stdout: EventEmitter; stderr: EventEmitter }
let root: string, manager: ProcessManager, children: Child[], send: ReturnType<typeof vi.fn>
beforeEach(async () => {
  vi.clearAllMocks()
  children = []
  send = vi.fn()
  manager = new ProcessManager()
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-process-'))
  await fs.outputJson(path.join(root, 'node_modules', '@slidev', 'cli', 'package.json'), { version: '53.0.0' })
  await fs.writeFile(path.join(root, 'slides.md'), '# Demo')
  mocks.getSettings.mockReturnValue(structuredClone(DEFAULT_SETTINGS))
  mocks.getProject.mockReturnValue({ id: 'p', trusted: true })
  mocks.acquire.mockResolvedValue(3030)
  mocks.ready.mockResolvedValue(undefined)
  mocks.execa.mockImplementation(() => {
    const child = Object.assign(new EventEmitter(), {
      pid: 9000 + children.length,
      exitCode: null as number | null,
      stdout: new EventEmitter(),
      stderr: new EventEmitter()
    })
    children.push(child)
    return child
  })
  mocks.kill.mockImplementation((pid: number, _signal: string, callback: () => void) => {
    const child = children.find((item) => item.pid === pid)
    if (child && child.exitCode === null) {
      child.exitCode = 0
      child.emit('exit', 0, 'SIGTERM')
    }
    callback()
  })
  manager.registerWindow(
    Object.assign(new EventEmitter(), { isDestroyed: () => false, webContents: { send } }) as never
  )
})
afterEach(async () => {
  await manager.stopAll()
  await fs.remove(root)
})
describe('server lifecycle', () => {
  it('publishes a compile result after Slidev logs an HMR update at info level', async () => {
    await manager.start('p', root, 'slides.md')
    const checkpoint = manager.captureCompileCheckpoint('p')
    expect(checkpoint).toBe(0)
    const pending = manager.waitForCompile('p', checkpoint, AbortSignal.timeout(2000))

    const args: string[] = mocks.execa.mock.calls[0][1]
    // Slidev defaults to warn and Vite only logs successful HMR at info.
    if (args.includes('--log') && args[args.indexOf('--log') + 1] === 'info') {
      children[0].stdout.emit('data', '11:58:28 AM [vite] (client) hmr update /slides.md__slidev_2.md\n')
    }

    await expect(pending).resolves.toEqual({ type: 'ok', seq: 1 })
    await expect(manager.waitForCompile('p', checkpoint, AbortSignal.timeout(100))).resolves.toEqual({
      type: 'ok',
      seq: 1
    })
  })

  it('returns the transform error, not the earlier HMR notification, as the first verdict', async () => {
    await manager.start('p', root, 'slides.md')
    const checkpoint = manager.captureCompileCheckpoint('p')
    const pending = manager.waitForCompile('p', checkpoint, AbortSignal.timeout(2000))
    children[0].stdout.emit('data', '12:07:47 PM [vite] (client) hmr update /slides.md__slidev_2.md\n')
    await new Promise((resolve) => setTimeout(resolve, 20))
    children[0].stderr.emit(
      'data',
      '12:07:47 PM [vite] Internal server error: Element is missing end tag.\n  Plugin: vite:vue\n  File: /work/slides.md__slidev_2.md:4:1\n'
    )
    children[0].stderr.emit(
      'data',
      '12:07:47 PM [vite] (client) [console.error] [vite] Failed to reload /slides.md__slidev_2.md.\n'
    )

    await expect(pending).resolves.toMatchObject({ type: 'error', summary: expect.stringContaining('missing end tag') })
    await expect(manager.waitForCompile('p', checkpoint, AbortSignal.timeout(100))).resolves.toMatchObject({
      type: 'error'
    })
  })

  it('excludes a buffered reload error that started before the repair checkpoint', async () => {
    await manager.start('p', root, 'slides.md')
    const invalidEdit = manager.waitForCompile('p', manager.captureCompileCheckpoint('p'), AbortSignal.timeout(2000))
    children[0].stderr.emit('data', '[vite] Internal server error: Element is missing end tag.\n\n')
    await expect(invalidEdit).resolves.toMatchObject({ type: 'error' })

    children[0].stderr.emit(
      'data',
      '[vite] (client) [console.error] [vite] Failed to reload /slides.md__slidev_2.md.\n'
    )
    const checkpoint = manager.captureCompileCheckpoint('p')
    const repair = manager.waitForCompile('p', checkpoint, AbortSignal.timeout(2000))
    children[0].stdout.emit('data', '[vite] (client) hmr update /slides.md__slidev_2.md\n')

    await expect(repair).resolves.toEqual({ type: 'ok', seq: checkpoint + 1 })
    expect(manager.getCompileErrors('p')).toEqual([])
  })

  it.each(['--log warn', '--log=error'])('does not override an explicit Slidev log level (%s)', async (extraArgs) => {
    const settings = structuredClone(DEFAULT_SETTINGS)
    settings.server.extraArgs = extraArgs
    mocks.getSettings.mockReturnValue(settings)
    await manager.start('p', root, 'slides.md')
    const args: string[] = mocks.execa.mock.calls[0][1]
    expect(args.slice(1, -3)).toEqual(extraArgs.split(' '))
  })

  it('authenticates local preview in LAN mode without logging the remote password', async () => {
    const settings = structuredClone(DEFAULT_SETTINGS)
    settings.server.bindMode = 'lan'
    settings.server.remotePassword = 'private&secret'
    mocks.getSettings.mockReturnValue(settings)
    const result = await manager.start('p', root, 'slides.md')
    expect(new URL(result.url).searchParams.get('password')).toBe('private&secret')
    children[0].stdout.emit('data', 'private slide show > http://localhost:3030/?password=private%26secret\n')
    await manager.stop('p')
    const logs = manager
      .getLogs('p')
      .map((line) => line.text)
      .join('\n')
    expect(logs).not.toContain('private&secret')
    expect(logs).not.toContain('private%26secret')
    expect(logs).toContain('[redacted]')
  })
  it('decodes UTF-8 characters split across output chunks', async () => {
    await manager.start('p', root, 'slides.md')
    const bytes = Buffer.from('Bài giảng: Học sâu\n')
    children[0].stdout.emit('data', bytes.subarray(0, 2))
    children[0].stdout.emit('data', bytes.subarray(2, 8))
    children[0].stdout.emit('data', bytes.subarray(8))
    await manager.stop('p')
    const logs = manager.getLogs('p').map((line) => line.text)
    expect(logs).toContain('Bài giảng: Học sâu')
    expect(logs.join('\n')).not.toContain('\uFFFD')
  })
  it('deduplicates starts, transitions to running and flushes batched output on stop', async () => {
    let ready!: () => void
    mocks.ready.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          ready = resolve
        })
    )
    const first = manager.start('p', root, 'slides.md'),
      second = manager.start('p', root, 'slides.md')
    expect(second).toBe(first)
    await vi.waitFor(() => expect(mocks.ready).toHaveBeenCalledOnce())
    expect(manager.getStatus('p')?.status).toBe('starting')
    ready()
    expect(await first).toEqual({ port: 3030, url: 'http://localhost:3030', lanUrl: undefined })
    expect(manager.getStatus('p')?.status).toBe('running')
    children[0].stdout.emit('data', 'test output\n')
    await manager.stop('p')
    expect(manager.getStatus('p')?.status).toBe('stopped')
    expect(
      send.mock.calls.some(
        ([channel, value]) =>
          channel === 'process:log-batch' && value.lines.some((line: { text: string }) => line.text === 'test output')
      )
    ).toBe(true)
    expect(mocks.execa).toHaveBeenCalledOnce()
  })
  it('stops while readiness is pending and rejects the start without leaving a server', async () => {
    mocks.ready.mockImplementation(
      (_port: number, options: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) =>
          options.signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true })
        )
    )
    const pending = manager.start('p', root, 'slides.md')
    const rejected = expect(pending).rejects.toThrow()
    await vi.waitFor(() => expect(manager.getStatus('p')?.status).toBe('starting'))
    expect(await manager.stop('p')).toBe(true)
    await rejected
    expect(manager.getStatus('p')?.status).toBe('stopped')
    expect(children[0].exitCode).toBe(0)
  })
  it('retries the next port when another process wins the reservation race', async () => {
    mocks.acquire.mockResolvedValueOnce(3030).mockResolvedValueOnce(3031)
    mocks.ready
      .mockImplementationOnce(async () => {
        children[0].stderr.emit('data', 'Port 3030 is already in use\n')
        throw new Error('not ready')
      })
      .mockResolvedValueOnce(undefined)
    expect((await manager.start('p', root, 'slides.md')).port).toBe(3031)
    expect(mocks.execa).toHaveBeenCalledTimes(2)
    expect(mocks.acquire.mock.calls[1][0]).toBe(3031)
  })
  it('requires trust before spawning a project and cancels the pending dialog when stopped', async () => {
    mocks.getProject.mockReturnValue({ id: 'p', trusted: false })
    const pending = manager.start('p', root, 'slides.md')
    const rejected = expect(pending).rejects.toThrow(/huỷ/)
    await vi.waitFor(() => expect(send.mock.calls.some(([channel]) => channel === 'process:needs-trust')).toBe(true))
    expect(mocks.execa).not.toHaveBeenCalled()
    await manager.stop('p')
    await rejected
    expect(send.mock.calls.some(([channel]) => channel === 'process:trust-cancelled')).toBe(true)
  })
})
