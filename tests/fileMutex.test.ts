import { describe, expect, it, vi } from 'vitest'
import { withFileLock } from '../electron/utils/fileMutex'

const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

describe('withFileLock', () => {
  it('serializes calls with the same key in arrival order without throwing', async () => {
    const log: string[] = []
    const gate = deferred()
    const first = withFileLock('/k', async () => {
      log.push('a:start')
      await gate.promise
      log.push('a:end')
      return 1
    })
    const second = withFileLock('/k', async () => {
      log.push('b:start')
      return 2
    })
    await new Promise((r) => setTimeout(r, 20))
    expect(log).toEqual(['a:start'])
    gate.resolve()
    expect(await Promise.all([first, second])).toEqual([1, 2])
    expect(log).toEqual(['a:start', 'a:end', 'b:start'])
  })
  it('runs different keys in parallel', async () => {
    const gate = deferred()
    const started: string[] = []
    const a = withFileLock('/a', async () => {
      started.push('a')
      await gate.promise
    })
    const b = withFileLock('/b', async () => {
      started.push('b')
    })
    await b
    expect(started).toEqual(['a', 'b'])
    gate.resolve()
    await a
  })
  it('rejects with BUSY after the timeout and never runs the waiting fn', async () => {
    const gate = deferred()
    const holder = withFileLock('/k', () => gate.promise)
    const fn = vi.fn(async () => 'x')
    await expect(withFileLock('/k', fn, 30)).rejects.toThrow(/BUSY/)
    gate.resolve()
    await holder
    await new Promise((r) => setTimeout(r, 20))
    expect(fn).not.toHaveBeenCalled()
  })
  it('a rejected fn does not block the queue', async () => {
    const failing = withFileLock('/k', async () => {
      throw new Error('boom')
    })
    await expect(failing).rejects.toThrow('boom')
    await expect(withFileLock('/k', async () => 'ok')).resolves.toBe('ok')
  })
  it('a call queued behind a rejecting fn still runs', async () => {
    const gate = deferred()
    const failing = withFileLock('/k', async () => {
      await gate.promise
      throw new Error('boom')
    })
    const next = withFileLock('/k', async () => 'ok')
    gate.resolve()
    await expect(failing).rejects.toThrow('boom')
    await expect(next).resolves.toBe('ok')
  })
})
