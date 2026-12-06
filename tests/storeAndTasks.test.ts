import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs-extra'
import path from 'path'
import os from 'os'
import { EventEmitter } from 'events'
import { ProjectStore } from '../electron/services/projectStore'
import { readSafeTextFile, assertTextWrite, MAX_TEXT_BYTES } from '../electron/utils/safeTextFile'
import { ServerSlots } from '../electron/services/serverSlots'
import { TaskRegistry, runTaskProcess } from '../electron/services/taskRegistry'
import { InstallQueue } from '../electron/services/installQueue'
import { ProcessStore } from '../src/state/processStore'
const dirs: string[] = []
const temp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-audit-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.removeSync(dir)
})
describe('durable settings', () => {
  it('flushes delayed writes before exit and recovers a corrupt primary from a valid backup', () => {
    const root = temp(),
      store = new ProjectStore(root)
    store.updateSettings({ editor: { fontSize: 23 } })
    store.flushSync()
    const fresh = new ProjectStore(root)
    expect(fresh.getSettings().editor.fontSize).toBe(23)
    fresh.updateSettings({ editor: { fontSize: 24 } })
    fresh.flushSync()
    fs.writeFileSync(path.join(root, 'projects.json'), '{truncated')
    const recovered = new ProjectStore(root)
    expect(recovered.getSettings().editor.fontSize).toBe(23)
    expect(recovered.recoveryWarnings).toHaveLength(1)
    expect(fs.readdirSync(root).some((file) => file.includes('.corrupt-'))).toBe(true)
    recovered.flushSync()
    expect(fs.readJsonSync(path.join(root, 'projects.json')).settings.editor.fontSize).toBe(23)
  })
  it('persists encrypted secrets while retaining usable values in memory', () => {
    const root = temp(),
      store = new ProjectStore(root)
    const storage = {
      isEncryptionAvailable: () => true,
      encryptString: (value: string) => Buffer.from(value.split('').reverse().join('')),
      decryptString: (value: Buffer) => value.toString().split('').reverse().join('')
    }
    store.enableSecretStorage(storage)
    store.updateSettings({ server: { remotePassword: 'private-secret' } })
    store.flushSync()
    expect(fs.readJsonSync(path.join(root, 'projects.json')).settings.server.remotePassword).toMatch(/^encrypted:/)
    const loaded = new ProjectStore(root)
    loaded.enableSecretStorage(storage)
    expect(loaded.getSettings().server.remotePassword).toBe('private-secret')
  })
})
describe('editor safe file IO', () => {
  it('rejects binary, invalid UTF8 and oversized writes without altering bytes', async () => {
    const root = temp(),
      binary = path.join(root, 'image.png'),
      unknown = path.join(root, 'asset'),
      large = path.join(root, 'large.md')
    await fs.writeFile(binary, Buffer.from([1, 2, 3]))
    await fs.writeFile(unknown, Buffer.from([0xff, 0xfe]))
    await fs.writeFile(large, 'x'.repeat(MAX_TEXT_BYTES + 1))
    expect((await readSafeTextFile(binary)).kind).toBe('binary')
    expect((await readSafeTextFile(unknown)).kind).toBe('binary')
    expect((await readSafeTextFile(large)).kind).toBe('too-large')
    await expect(assertTextWrite(binary, 'broken')).rejects.toThrow()
    expect(await fs.readFile(binary)).toEqual(Buffer.from([1, 2, 3]))
  })
})
describe('resource queues', () => {
  it('keeps a lifetime server lease, removes cancelled requests and admits next after release', async () => {
    const slots = new ServerSlots(() => 1),
      a = new AbortController(),
      b = new AbortController(),
      c = new AbortController()
    await slots.acquire('a', a.signal)
    const queued = slots.acquire('b', b.signal)
    const rejection = expect(queued).rejects.toThrow('huỷ')
    b.abort()
    await rejection
    const started = vi.fn()
    const next = slots.acquire('c', c.signal).then(started)
    await Promise.resolve()
    expect(started).not.toHaveBeenCalled()
    slots.release('a')
    await next
    expect(started).toHaveBeenCalledOnce()
  })
  it('serializes installation and cancels queued work without running it', async () => {
    const queue = new InstallQueue(),
      controller = new AbortController()
    let finish!: () => void
    const first = queue.run(
      'first',
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        })
    )
    const run = vi.fn(async () => 2),
      second = queue.run('second', run, controller.signal)
    const rejection = expect(second).rejects.toThrow('huỷ')
    controller.abort()
    await rejection
    finish()
    await first
    expect(run).not.toHaveBeenCalled()
  })
  it('locks tasks, verifies cancellation owner and releases on cancellation', async () => {
    const registry = new TaskRegistry(),
      owner = Object.assign(new EventEmitter(), { id: 9 })
    const pending = registry.run(
      'export',
      owner as never,
      (signal) => new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()))
    )
    await expect(registry.run('export', owner as never, async () => 1)).rejects.toThrow('đang chạy')
    expect(registry.cancel('export', 2)).toBe(false)
    expect(registry.cancel('export', 9)).toBe(true)
    await pending
    expect(await registry.run('export', owner as never, async () => 3)).toBe(3)
  })
  it('waits for cancelled tasks to finish rollback before shutdown completes', async () => {
    const registry = new TaskRegistry(),
      owner = Object.assign(new EventEmitter(), { id: 9 })
    let rollback!: () => void
    const aborted = vi.fn()
    const pending = registry.run(
      'scaffold',
      owner as never,
      (signal) =>
        new Promise<void>((resolve) => {
          rollback = resolve
          signal.addEventListener('abort', aborted, { once: true })
        })
    )
    const completed = vi.fn()
    const shutdown = registry.cancelAll().then(completed)
    await Promise.resolve()
    expect(aborted).toHaveBeenCalledOnce()
    expect(completed).not.toHaveBeenCalled()
    rollback()
    await Promise.all([pending, shutdown])
    expect(completed).toHaveBeenCalledOnce()
    expect(owner.listenerCount('destroyed')).toBe(0)
  })
  it('retains bounded diagnostic output from a failed real child process', async () => {
    const result = await runTaskProcess(
      process.execPath,
      [
        '-e',
        "process.stdout.write('x'.repeat(9000)); process.stderr.write('Unsupported exporting format'); process.exitCode = 1"
      ],
      {}
    )
    expect(result.exitCode).toBe(1)
    expect(result.stdout).toHaveLength(8000)
    expect(result.stderr).toContain('Unsupported exporting format')
  })
  it('decodes UTF-8 characters split across chunks of a real child process', async () => {
    const logged: string[] = []
    const result = await runTaskProcess(
      process.execPath,
      [
        '-e',
        "const b = Buffer.from('Bài giảng'); process.stdout.write(b.subarray(0, 2)); setTimeout(() => process.stdout.write(b.subarray(2)), 100)"
      ],
      {},
      undefined,
      (line) => logged.push(line)
    )
    expect(result.stdout).toBe('Bài giảng')
    expect(logged.join('')).toBe('Bài giảng')
  })
  it('terminates an active child process and reports cancellation explicitly', async () => {
    const controller = new AbortController()
    const pending = runTaskProcess(
      process.execPath,
      ['-e', "console.log('ready'); setInterval(() => {}, 1000)"],
      {},
      controller.signal,
      () => controller.abort()
    )
    await expect(pending).rejects.toThrow('Đã huỷ tác vụ')
  })
})
it('isolates log listeners from status subscribers and deduplicates replayed sequences', () => {
  const store = new ProcessStore(),
    status = vi.fn(),
    logs = vi.fn()
  store.subscribeChannel('p', status, 'status')
  store.subscribeChannel('p', logs, 'logs')
  store.setStatus({ projectId: 'p', status: 'running' })
  const snapshot = store.getStatusSnapshot('p')
  status.mockClear()
  store.appendLogs('p', [{ text: 'a', type: 'stdout', seq: 1 }])
  store.appendLogs('p', [{ text: 'a', type: 'stdout', seq: 1 }])
  expect(status).not.toHaveBeenCalled()
  expect(logs).toHaveBeenCalledOnce()
  expect(store.getStatusSnapshot('p')).toBe(snapshot)
})
it('scrubs legacy plaintext passwords from primary and recovery backups', () => {
  const root = temp(),
    initial = new ProjectStore(root)
  const data = fs.readJsonSync(path.join(root, 'projects.json'))
  data.settings.server.remotePassword = 'legacy-private-secret'
  fs.writeJsonSync(path.join(root, 'projects.json'), data)
  fs.writeJsonSync(path.join(root, 'projects.json.bak-v1'), data)
  const loaded = new ProjectStore(root)
  loaded.enableSecretStorage({
    isEncryptionAvailable: () => true,
    encryptString: (value) => Buffer.from(value),
    decryptString: (value) => value.toString()
  })
  expect(loaded.getSettings().server.remotePassword).toBe('legacy-private-secret')
  for (const name of fs.readdirSync(root).filter((name) => name.startsWith('projects.json')))
    expect(fs.readFileSync(path.join(root, name), 'utf8')).not.toContain('legacy-private-secret')
  initial.flushSync()
})
it('deduplicates registered decks and validates dependency and frontmatter alternatives', async () => {
  const root = temp(),
    project = path.join(root, 'deck'),
    store = new ProjectStore(path.join(root, 'config'))
  await fs.ensureDir(project)
  await fs.writeFile(path.join(project, 'slides.md'), '# Plain markdown')
  expect((await store.validateSlidevFolder(project)).valid).toBe(false)
  await fs.writeJson(path.join(project, 'package.json'), { devDependencies: { '@slidev/cli': '53.0.0' } })
  const one = await store.addProjectFromFolder(project),
    two = await store.addProjectFromFolder(path.join(project, '.'))
  expect(one.id).toBe(two.id)
  expect(store.getProjects()).toHaveLength(1)
  expect(one.trusted).toBe(false)
  await fs.remove(path.join(project, 'package.json'))
  await fs.writeFile(path.join(project, 'slides.md'), '---\ntheme: default\n---\n# Deck')
  expect((await store.validateSlidevFolder(project)).entryFiles).toEqual(['slides.md'])
})
it('migrates v1 settings and clamps invalid settings', () => {
  const root = temp()
  fs.writeJsonSync(path.join(root, 'projects.json'), {
    projects: [],
    settings: { themeMode: 'light', editorFontSize: 22 }
  })
  const store = new ProjectStore(root)
  expect(store.getSettings().settingsVersion).toBe(2)
  expect(store.getSettings().editor.fontSize).toBe(22)
  store.updateSettings({
    editor: { fontSize: 1000 },
    server: { maxConcurrentServers: -10 },
    preview: { navMode: 'unknown' as never }
  })
  store.flushSync()
  expect(store.getSettings().editor.fontSize).toBeLessThan(1000)
  expect(store.getSettings().server.maxConcurrentServers).toBeGreaterThan(0)
  expect(store.getSettings().preview.navMode).toBe('paged')
})
it('releases install queue after failure and rejects already-aborted work', async () => {
  const queue = new InstallQueue(),
    run = vi.fn(async () => 1),
    controller = new AbortController()
  controller.abort()
  await expect(queue.run('cancelled', run, controller.signal)).rejects.toThrow(/huỷ/)
  expect(run).not.toHaveBeenCalled()
  await expect(
    queue.run('failure', async () => {
      throw new Error('failed')
    })
  ).rejects.toThrow('failed')
  expect(await queue.run('after failure', run)).toBe(1)
})
it('cancels work on owner destruction and timeout, then permits another run', async () => {
  const registry = new TaskRegistry(),
    owner = Object.assign(new EventEmitter(), { id: 2 })
  const untilAbort = (signal: AbortSignal) =>
    new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))
  const first = registry.run('scaffold', owner as never, untilAbort)
  owner.emit('destroyed')
  await first
  await registry.run('scaffold', owner as never, untilAbort, 5)
  expect(owner.listenerCount('destroyed')).toBe(0)
})
