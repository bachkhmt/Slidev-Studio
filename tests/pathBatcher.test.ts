import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPathBatcher } from '../electron/utils/pathBatcher'

afterEach(() => {
  vi.useRealTimers()
})

describe('createPathBatcher', () => {
  it('delivers every path changed within one debounce window, once', () => {
    vi.useFakeTimers()
    const emit = vi.fn()
    const batch = createPathBatcher(150, emit)
    batch.add('/p/slides.md')
    vi.advanceTimersByTime(100)
    batch.add('/p/pages/intro.md')
    batch.add('/p/slides.md')
    vi.advanceTimersByTime(149)
    expect(emit).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(emit).toHaveBeenCalledTimes(1)
    expect(emit.mock.calls[0][0]).toEqual(['/p/slides.md', '/p/pages/intro.md'])
  })
  it('starts a fresh batch after emitting', () => {
    vi.useFakeTimers()
    const emit = vi.fn()
    const batch = createPathBatcher(150, emit)
    batch.add('/a.md')
    vi.advanceTimersByTime(150)
    batch.add('/b.md')
    vi.advanceTimersByTime(150)
    expect(emit.mock.calls).toEqual([[['/a.md']], [['/b.md']]])
  })
  it('emits nothing after dispose', () => {
    vi.useFakeTimers()
    const emit = vi.fn()
    const batch = createPathBatcher(150, emit)
    batch.add('/a.md')
    batch.dispose()
    vi.advanceTimersByTime(500)
    expect(emit).not.toHaveBeenCalled()
  })
})
