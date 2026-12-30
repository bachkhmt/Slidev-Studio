import { afterEach, describe, expect, it, vi } from 'vitest'
import { DocumentStore } from '../src/state/documentStore'
import { DEFAULT_SETTINGS } from '../shared/settings'
const stores: DocumentStore[] = []
function setup() {
  const io = { readFile: vi.fn(async () => '# initial'), writeFile: vi.fn(async () => {}) }
  const store = new DocumentStore(io)
  stores.push(store)
  store.configure({ ...DEFAULT_SETTINGS.editor, autoSave: 'off' })
  return { store, io }
}
afterEach(() => {
  stores.forEach((s) => s.reset())
  stores.length = 0
  vi.useRealTimers()
})
describe('revisioned document saves and close policy', () => {
  it('autosaves report Markdown containing ordinary colon prose without the Slidev guard', async () => {
    vi.useFakeTimers()
    const { store, io } = setup()
    store.configure({ ...DEFAULT_SETTINGS.editor, autoSave: 'afterDelay', autoSaveDelayMs: 100 })
    await store.load('/report/main.md')
    store.setMarkdownReport('/report/main.md', true)
    const content = '---\ntitle: Report\n---\n# Body\n\nNote: ordinary prose.'
    store.edit('/report/main.md', content)
    await vi.advanceTimersByTimeAsync(100)
    expect(io.writeFile).toHaveBeenCalledWith('/report/main.md', content)
    expect(store.get('/report/main.md').guard).toBeUndefined()
  })
  it('flushes a project containing clean read-only shared files before selecting a team section', async () => {
    const { store, io } = setup()
    await store.load('/team/slides.md')
    store.setWritable('/team/slides.md', false)
    await expect(store.flushProject('/team')).resolves.toBeUndefined()
    expect(io.writeFile).not.toHaveBeenCalled()
  })
  it('does not flush a dirty file after section write permission has been revoked', async () => {
    const { store, io } = setup()
    await store.load('/team/sections/intro.md')
    store.edit('/team/sections/intro.md', '# draft')
    store.setWritable('/team/sections/intro.md', false)
    await expect(store.flushProject('/team')).rejects.toThrow(/chỉ xem/)
    expect(io.writeFile).not.toHaveBeenCalled()
    expect(store.get('/team/sections/intro.md').revision).not.toBe(store.get('/team/sections/intro.md').savedRevision)
  })
  it('refreshes a clean cached document after an external change but preserves a dirty draft', async () => {
    const { store, io } = setup()
    let mtimeMs = 1
    Object.assign(io, { statFile: async () => ({ mtimeMs, size: 10 }) })
    await store.load('/external.md')
    io.readFile.mockResolvedValue('# changed outside')
    mtimeMs++
    await store.load('/external.md')
    expect(store.get('/external.md').content).toBe('# changed outside')
    store.edit('/external.md', '# my draft')
    io.readFile.mockResolvedValue('# another outside change')
    mtimeMs++
    await store.load('/external.md')
    expect(store.get('/external.md').content).toBe('# my draft')
  })
  it('bumps diskVersion when a clean document changes outside the app', async () => {
    const { store, io } = setup()
    let mtimeMs = 1
    Object.assign(io, { statFile: async () => ({ mtimeMs, size: 10 }) })
    await store.load('/external.md')
    expect(store.get('/external.md').diskVersion || 0).toBe(0)
    io.readFile.mockResolvedValue('# changed outside')
    mtimeMs++
    await store.load('/external.md')
    expect(store.get('/external.md').diskVersion).toBe(1)
  })
  it('lists unsaved drafts below a folder before it is renamed or trashed', async () => {
    const { store } = setup()
    await store.load('/p/chapters/a.tex')
    await store.load('/p/chapters-old/b.tex')
    store.edit('/p/chapters/a.tex', 'draft')
    store.edit('/p/chapters-old/b.tex', 'draft')
    expect(store.dirtyUnder('/p/chapters')).toEqual(['/p/chapters/a.tex'])
  })
  it('does not allow an unread file to be overwritten after a read error', async () => {
    const { store, io } = setup()
    io.readFile.mockRejectedValue(new Error('read denied'))
    await store.load('/unread.md')
    store.edit('/unread.md', 'replacement')
    await store.save('/unread.md')
    expect(io.writeFile).not.toHaveBeenCalled()
    expect(store.get('/unread.md').revision).toBe(0)
  })
  it('serializes revisions and coalesces duplicate saves', async () => {
    const { store, io } = setup()
    await store.load('/a.md')
    store.edit('/a.md', 'v1')
    let done!: () => void
    io.writeFile.mockImplementationOnce(
      () =>
        new Promise<void>((r) => {
          done = r
        })
    )
    const first = store.save('/a.md')
    await Promise.resolve()
    await Promise.resolve()
    store.edit('/a.md', 'v2')
    const second = store.save('/a.md')
    const third = store.save('/a.md')
    done()
    await Promise.all([first, second, third])
    expect(io.writeFile.mock.calls).toEqual([
      ['/a.md', 'v1'],
      ['/a.md', 'v2']
    ])
    expect(store.get('/a.md').savedRevision).toBe(2)
  })
  it('cancelling or failing a close retains the draft', async () => {
    const { store, io } = setup()
    await store.load('/a.md')
    store.edit('/a.md', 'draft')
    expect(await store.prepareClose(undefined, async () => 'cancel')).toBe(false)
    io.writeFile.mockRejectedValue(new Error('disk full'))
    expect(await store.prepareClose(undefined, async () => 'save')).toBe(false)
    expect(store.get('/a.md').content).toBe('draft')
    expect(store.get('/a.md').savedRevision).toBe(0)
  })
  it('autosaves valid content on close before the debounce fires, without prompting', async () => {
    const { store, io } = setup()
    store.configure(DEFAULT_SETTINGS.editor)
    await store.load('/a.md')
    store.edit('/a.md', '# final')
    const choose = vi.fn()
    expect(await store.prepareClose(undefined, choose)).toBe(true)
    expect(io.writeFile).toHaveBeenCalledWith('/a.md', '# final')
    expect(choose).not.toHaveBeenCalled()
  })
  it('guard blocks automatic writes and manual save is explicit', async () => {
    const { store, io } = setup()
    store.configure(DEFAULT_SETTINGS.editor)
    await store.load('/a.md')
    store.edit('/a.md', '```js\nunclosed')
    expect(await store.prepareClose(undefined, async () => 'cancel')).toBe(false)
    expect(io.writeFile).not.toHaveBeenCalled()
    expect(await store.prepareClose(undefined, async () => 'save')).toBe(true)
    expect(io.writeFile).toHaveBeenCalledTimes(1)
  })
  it('coalesces concurrent close requests and never touches another project', async () => {
    const { store, io } = setup()
    await store.load('/a/slides.md')
    await store.load('/b/slides.md')
    store.edit('/a/slides.md', 'a')
    store.edit('/b/slides.md', 'b')
    let choose!: (v: 'cancel') => void
    const prompt = vi.fn(
      () =>
        new Promise<'cancel'>((r) => {
          choose = r
        })
    )
    const p = store.prepareClose('/a', prompt)
    const q = store.prepareClose('/a', prompt)
    await vi.waitFor(() => expect(prompt).toHaveBeenCalledTimes(1))
    choose('cancel')
    await Promise.all([p, q])
    expect(prompt).toHaveBeenCalledTimes(1)
    expect(io.writeFile).not.toHaveBeenCalled()
  })
  it('a window-close request also flushes other projects after an in-flight tab close', async () => {
    const { store, io } = setup()
    await store.load('/a/slides.md')
    await store.load('/b/slides.md')
    store.edit('/a/slides.md', 'a')
    store.edit('/b/slides.md', 'b')
    let resolve!: (choice: 'save') => void
    const first = store.prepareClose(
      '/a',
      () =>
        new Promise<'save'>((r) => {
          resolve = r
        })
    )
    const all = store.prepareClose(undefined, async () => 'save')
    await vi.waitFor(() => expect(resolve).toBeTypeOf('function'))
    resolve('save')
    expect(await first).toBe(true)
    expect(await all).toBe(true)
    expect(io.writeFile).toHaveBeenCalledWith('/b/slides.md', 'b')
  })
})
describe('external change conflicts (step 0)', () => {
  const STALE = new Error('Error invoking remote method: STALE_FILE: file changed on disk')
  function setupStamped() {
    const disk = { mtimeMs: 1, size: 10, text: '# initial' }
    const io = {
      readFile: vi.fn(async () => disk.text),
      writeFile: vi.fn(async (..._a: unknown[]): Promise<unknown> => undefined),
      statFile: vi.fn(async () => ({ mtimeMs: disk.mtimeMs, size: disk.size })),
      watch: vi.fn()
    }
    const store = new DocumentStore(io)
    stores.push(store)
    store.configure({ ...DEFAULT_SETTINGS.editor, autoSave: 'off' })
    return { store, io, disk }
  }
  const touch = (disk: { mtimeMs: number; size: number; text: string }, text: string) => {
    disk.mtimeMs++
    disk.text = text
  }
  async function conflicted(path = '/a.md') {
    const ctx = setupStamped()
    await ctx.store.load(path)
    ctx.store.edit(path, 'mine')
    ctx.io.writeFile.mockRejectedValueOnce(STALE)
    await expect(ctx.store.save(path)).rejects.toThrow(/STALE_FILE/)
    ctx.io.writeFile.mockClear()
    return ctx
  }

  it('sends the loaded stamp as expectedStamp on save', async () => {
    const { store, io } = setupStamped()
    await store.load('/a.md')
    store.edit('/a.md', 'v1')
    await store.save('/a.md')
    expect(io.writeFile).toHaveBeenCalledWith('/a.md', 'v1', { mtimeMs: 1, size: 10 })
  })
  it('stale save sets conflict, keeps content and revision, and throws STALE_FILE', async () => {
    const { store } = await conflicted()
    const snap = store.get('/a.md')
    expect(snap.conflict).toEqual({ detectedAt: expect.any(Number) })
    expect(snap.saving).toBe(false)
    expect(snap.content).toBe('mine')
    expect(snap.revision).toBe(1)
    expect(snap.savedRevision).toBe(0)
  })
  it('uses the FileStamp returned by writeFile as the new stamp instead of statFile', async () => {
    const { store, io } = setupStamped()
    await store.load('/a.md')
    io.statFile.mockClear()
    io.writeFile.mockResolvedValueOnce({ mtimeMs: 5, size: 2 })
    store.edit('/a.md', 'v1')
    await store.save('/a.md')
    expect(io.statFile).not.toHaveBeenCalled()
    store.edit('/a.md', 'v2')
    await store.save('/a.md')
    expect(io.writeFile).toHaveBeenLastCalledWith('/a.md', 'v2', { mtimeMs: 5, size: 2 })
  })
  it('falls back to statFile when writeFile returns no stamp', async () => {
    const { store, io, disk } = setupStamped()
    await store.load('/a.md')
    disk.mtimeMs = 7
    store.edit('/a.md', 'v1')
    await store.save('/a.md')
    store.edit('/a.md', 'v2')
    await store.save('/a.md')
    expect(io.writeFile).toHaveBeenLastCalledWith('/a.md', 'v2', { mtimeMs: 7, size: 10 })
  })
  it('save with force omits expectedStamp', async () => {
    const { store, io } = setupStamped()
    await store.load('/a.md')
    store.edit('/a.md', 'v1')
    await store.save('/a.md', true, true)
    expect(io.writeFile.mock.calls[0][2]).toBeUndefined()
  })
  it('does not autosave while conflicted', async () => {
    vi.useFakeTimers()
    const { store, io } = await conflicted()
    store.configure({ ...DEFAULT_SETTINGS.editor, autoSave: 'afterDelay', autoSaveDelayMs: 100 })
    store.edit('/a.md', 'mine 2')
    await vi.advanceTimersByTimeAsync(500)
    expect(io.writeFile).not.toHaveBeenCalled()
  })
  it('checkDisk reloads a clean entry whose stamp changed', async () => {
    const { store, disk } = setupStamped()
    await store.load('/a.md')
    touch(disk, '# outside')
    await store.checkDisk('/a.md')
    expect(store.get('/a.md').content).toBe('# outside')
    expect(store.get('/a.md').conflict).toBeUndefined()
  })
  it('checkDisk flags a dirty entry whose stamp changed and keeps the draft', async () => {
    const { store, disk } = setupStamped()
    await store.load('/a.md')
    store.edit('/a.md', 'draft')
    touch(disk, '# outside')
    await store.checkDisk('/a.md')
    expect(store.get('/a.md').conflict).toBeDefined()
    expect(store.get('/a.md').content).toBe('draft')
  })
  it('checkDisk leaves a dirty entry alone when the stamp is unchanged', async () => {
    const { store } = setupStamped()
    await store.load('/a.md')
    store.edit('/a.md', 'draft')
    await store.checkDisk('/a.md')
    expect(store.get('/a.md').conflict).toBeUndefined()
  })
  it('checkDisk ignores unknown entries and entries that are saving', async () => {
    const { store, io, disk } = setupStamped()
    await expect(store.checkDisk('/missing.md')).resolves.toBeUndefined()
    await store.load('/a.md')
    store.edit('/a.md', 'draft')
    let done!: () => void
    io.writeFile.mockImplementationOnce(() => new Promise<void>((r) => (done = r)))
    const saving = store.save('/a.md')
    await vi.waitFor(() => expect(store.get('/a.md').saving).toBe(true))
    touch(disk, '# outside')
    await store.checkDisk('/a.md')
    expect(store.get('/a.md').conflict).toBeUndefined()
    done()
    await saving
  })
  it('handleExternalChange checks matching entries only, matching paths through documentKey', async () => {
    const { store, disk } = setupStamped()
    await store.load('C:\\Proj\\a.md')
    await store.load('/other.md')
    touch(disk, '# outside')
    await store.handleExternalChange(['c:/proj/A.md'])
    expect(store.get('C:\\Proj\\a.md').content).toBe('# outside')
    expect(store.get('/other.md').content).toBe('# initial')
  })
  it('checkOpen checks every entry that has a listener', async () => {
    const { store, disk } = setupStamped()
    await store.load('/watched.md')
    await store.load('/unwatched.md')
    const off = store.subscribe('/watched.md', () => {})
    touch(disk, '# outside')
    await store.checkOpen()
    expect(store.get('/watched.md').content).toBe('# outside')
    expect(store.get('/unwatched.md').content).toBe('# initial')
    off()
  })
  it("resolveConflict 'mine' force-saves and clears the conflict", async () => {
    const { store, io } = await conflicted()
    await store.resolveConflict('/a.md', 'mine')
    expect(io.writeFile).toHaveBeenCalledTimes(1)
    expect(io.writeFile.mock.calls[0].slice(0, 2)).toEqual(['/a.md', 'mine'])
    expect(io.writeFile.mock.calls[0][2]).toBeUndefined()
    expect(store.get('/a.md').conflict).toBeUndefined()
    expect(store.get('/a.md').savedRevision).toBe(store.get('/a.md').revision)
  })
  it("resolveConflict 'disk' adopts disk content, discards the draft and clears state", async () => {
    const { store, io, disk } = await conflicted()
    touch(disk, '# agent edit')
    await store.resolveConflict('/a.md', 'disk')
    const snap = store.get('/a.md')
    expect(io.writeFile).not.toHaveBeenCalled()
    expect(snap.content).toBe('# agent edit')
    expect(snap.savedRevision).toBe(snap.revision)
    expect(snap.conflict).toBeUndefined()
    expect(snap.error).toBeUndefined()
    expect(snap.guard).toBeUndefined()
    store.edit('/a.md', 'next')
    await store.save('/a.md')
    expect(io.writeFile.mock.calls[0][2]).toEqual({ mtimeMs: disk.mtimeMs, size: disk.size })
  })
  it('flushProject does not write conflicted entries and rejects with STALE_FILE', async () => {
    const { store, io } = await conflicted('/p/a.md')
    await expect(store.flushProject('/p')).rejects.toThrow(/STALE_FILE/)
    expect(io.writeFile).not.toHaveBeenCalled()
    expect(store.get('/p/a.md').content).toBe('mine')
  })
  it('flushProject saves other dirty entries before rejecting for a conflict', async () => {
    const { store, io } = setupStamped()
    await store.load('/p/a.md')
    await store.load('/p/b.md')
    store.edit('/p/a.md', 'a')
    store.edit('/p/b.md', 'b')
    io.writeFile.mockRejectedValueOnce(STALE)
    await expect(store.save('/p/a.md')).rejects.toThrow(/STALE_FILE/)
    io.writeFile.mockClear()
    await expect(store.flushProject('/p')).rejects.toThrow(/STALE_FILE/)
    expect(io.writeFile).toHaveBeenCalledTimes(1)
    expect(io.writeFile.mock.calls[0].slice(0, 2)).toEqual(['/p/b.md', 'b'])
  })
  it('prepareClose lists conflicted entries even with autosave on, with an external-change reason', async () => {
    const { store } = await conflicted()
    store.configure(DEFAULT_SETTINGS.editor)
    const choose = vi.fn(async () => 'cancel' as const)
    expect(await store.prepareClose(undefined, choose)).toBe(false)
    expect(choose).toHaveBeenCalledTimes(1)
    const [files, reason] = choose.mock.calls[0] as unknown as [string[], string]
    expect(files).toEqual(['/a.md'])
    expect(reason).toContain('thay đổi bên ngoài')
  })
  it('prepareClose cancel keeps the draft and the conflict, without writing', async () => {
    const { store, io } = await conflicted()
    expect(await store.prepareClose(undefined, async () => 'cancel')).toBe(false)
    expect(io.writeFile).not.toHaveBeenCalled()
    expect(store.get('/a.md').content).toBe('mine')
    expect(store.get('/a.md').conflict).toBeDefined()
  })
  it('prepareClose save forces only the conflicted entry; other entries keep the stamp check', async () => {
    const { store, io } = setupStamped()
    store.configure(DEFAULT_SETTINGS.editor)
    await store.load('/a.md')
    await store.load('/b.md')
    store.edit('/a.md', 'a')
    io.writeFile.mockRejectedValueOnce(STALE)
    await expect(store.save('/a.md')).rejects.toThrow(/STALE_FILE/)
    store.edit('/b.md', 'b')
    io.writeFile.mockClear()
    expect(await store.prepareClose(undefined, async () => 'save')).toBe(true)
    const byPath = Object.fromEntries(io.writeFile.mock.calls.map((c) => [c[0], c[2]]))
    expect(byPath['/a.md']).toBeUndefined()
    expect(byPath['/b.md']).toEqual({ mtimeMs: 1, size: 10 })
    expect(Object.keys(byPath).sort()).toEqual(['/a.md', '/b.md'])
    expect(store.get('/a.md').conflict).toBeUndefined()
  })
  it('prepareClose discard updates the stamp and clears the conflict', async () => {
    const { store, io, disk } = await conflicted()
    touch(disk, '# agent edit')
    expect(await store.prepareClose(undefined, async () => 'discard')).toBe(true)
    const snap = store.get('/a.md')
    expect(io.writeFile).not.toHaveBeenCalled()
    expect(snap.conflict).toBeUndefined()
    expect(snap.content).toBe('# agent edit')
    expect(snap.savedRevision).toBe(snap.revision)
    store.edit('/a.md', 'later')
    await store.save('/a.md')
    expect(io.writeFile.mock.calls[0][2]).toEqual({ mtimeMs: disk.mtimeMs, size: disk.size })
  })
  it('calls io.watch with the entry paths, coalesced in a microtask', async () => {
    const { store, io } = setupStamped()
    store.get('/a.md')
    store.get('/b.md')
    expect(io.watch).not.toHaveBeenCalled()
    await Promise.resolve()
    await Promise.resolve()
    expect(io.watch).toHaveBeenCalledTimes(1)
    expect([...io.watch.mock.calls[0][0]].sort()).toEqual(['/a.md', '/b.md'])
  })
  it('prepareClose save does not force a file that became conflicted while the dialog was open', async () => {
    const { store, io, disk } = setupStamped()
    await store.load('/a.md')
    store.edit('/a.md', 'draft')
    const choose = vi.fn(async () => {
      touch(disk, '# agent edit while the dialog is open')
      await store.checkDisk('/a.md')
      expect(store.get('/a.md').conflict).toBeDefined()
      return 'save' as const
    })
    expect(await store.prepareClose(undefined, choose)).toBe(false)
    expect(io.writeFile).not.toHaveBeenCalled()
    expect(store.get('/a.md').content).toBe('draft')
  })
  it('checkDisk does not flag a conflict from a stat that predates our own save', async () => {
    const { store, io, disk } = setupStamped()
    await store.load('/a.md')
    store.edit('/a.md', 'draft')
    let releaseStat!: () => void
    io.statFile.mockImplementationOnce(
      () => new Promise((r) => (releaseStat = () => r({ mtimeMs: disk.mtimeMs, size: disk.size })))
    )
    const checking = store.checkDisk('/a.md')
    // Our own save lands (new stamp) while the stat above is still in flight.
    io.writeFile.mockResolvedValueOnce({ mtimeMs: 2, size: 5 })
    await store.save('/a.md')
    store.edit('/a.md', 'draft 2')
    disk.mtimeMs = 1
    releaseStat()
    await checking
    expect(store.get('/a.md').conflict).toBeUndefined()
  })
})
