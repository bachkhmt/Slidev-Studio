import { describe, expect, it, vi } from 'vitest'
import { buildSlideMap, SlideMapCache, findSlidesForLocation, isInsideRoot } from '../src/lib/slideMap'
const files = new Map([
  ['/p/slides.md', '# Head\n---\nsrc: ./pages/intro.md\n---\n\n---\n# Tail'],
  ['/p/pages/intro.md', '# A\n---\n# B\n---\n# C']
])
const reader = async (file: string) => {
  if (!files.has(file)) throw new Error('Missing')
  return files.get(file)!
}
describe('resolved slide map', () => {
  it('expands three imported slides and shifts the entry tail by two', async () => {
    const map = await buildSlideMap('/p/slides.md', reader)
    expect(map).toHaveLength(5)
    expect(map[4]).toMatchObject({ no: 5, file: '/p/slides.md', contentStartLine: 7 })
    expect(findSlidesForLocation(map, '/p/pages/intro.md', 3).map((s) => s.no)).toEqual([3])
  })
  it('supports selected slides, nested imports, Windows paths and cycles', async () => {
    const data: Record<string, string> = {
      'C:/p/main.md': '---\nsrc: ./pages/a.md#2-3\n---',
      'C:/p/pages/a.md': '# First\n---\nsrc: ./b.md\n---',
      'C:/p/pages/b.md': '# Second\n---\n# Third',
      '/cycle.md': '---\nsrc: ./cycle.md\n---'
    }
    const read = async (p: string) => {
      if (!(p in data)) throw new Error('missing')
      return data[p]
    }
    expect((await buildSlideMap('C:\\p\\main.md', read)).map((s) => s.file)).toEqual([
      'C:/p/pages/b.md',
      'C:/p/pages/b.md'
    ])
    expect((await buildSlideMap('/cycle.md', read))[0].missing).toBe(true)
    expect((await buildSlideMap('/missing.md', read))[0].missing).toBe(true)
  })
  it('coalesces concurrent reads and invalidates dependencies', async () => {
    const read = vi.fn(reader),
      cache = new SlideMapCache(read)
    await Promise.all([cache.get('/p/slides.md'), cache.get('/p/slides.md')])
    expect(read).toHaveBeenCalledTimes(2)
    cache.invalidate('/unrelated.md')
    await cache.get('/p/slides.md')
    expect(read).toHaveBeenCalledTimes(2)
    cache.invalidate('/p/pages/intro.md')
    await cache.get('/p/slides.md')
    expect(read).toHaveBeenCalledTimes(4)
  })
  it.each([
    ['/p', '/p/../etc/hosts', false],
    ['/p', '/p/file.md', true],
    ['/p', '/prefix/file.md', false],
    ['C:/p', 'c:\\p\\a.md', true],
    ['C:/p', 'C:/p/../../a.md', false]
  ])('bounds %s against %s', (root, candidate, expected) =>
    expect(isInsideRoot(root as string, candidate as string)).toBe(expected)
  )
})
it('never follows imported sources outside the current project', async () => {
  const read = vi.fn(async (file: string) =>
    file === '/deck/slides.md' ? '---\nsrc: ../other/slides.md\n---\n' : '# private'
  )
  const slides = await buildSlideMap('/deck/slides.md', read)
  expect(read).toHaveBeenCalledOnce()
  expect(slides[0]).toMatchObject({ file: '/deck/slides.md', missing: true })
})
