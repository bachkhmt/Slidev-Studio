import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { guardedWrite, UNKNOWN_STAMP } from '../electron/utils/guardedWrite'
import { readStamp } from '../electron/utils/staleCheck'

let dir: string
let file: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'guarded-write-'))
  file = join(dir, 'slides.md')
  await writeFile(file, '# base')
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})
const plainWrite = (content: string) => async (beforeWrite: () => Promise<void>) => {
  await beforeWrite()
  await writeFile(file, content)
}

describe('guardedWrite (compare-and-swap)', () => {
  it('writes when the stamp matches and returns the new stamp', async () => {
    const stamp = await guardedWrite(file, '# mine', await readStamp(file), plainWrite('# mine'))
    expect(await readFile(file, 'utf8')).toBe('# mine')
    expect(stamp).toEqual(await readStamp(file))
  })
  it('rejects STALE_FILE and leaves the file untouched when it changed on disk', async () => {
    const seen = await readStamp(file)
    await writeFile(file, '# agent edit, longer')
    await expect(guardedWrite(file, '# mine', seen, plainWrite('# mine'))).rejects.toThrow(/^STALE_FILE/)
    expect(await readFile(file, 'utf8')).toBe('# agent edit, longer')
  })
  it('lets exactly one of two concurrent writers with the same base stamp win', async () => {
    const seen = await readStamp(file)
    const results = await Promise.allSettled([
      guardedWrite(file, '# first writer', seen, plainWrite('# first writer')),
      guardedWrite(file, '# second', seen, plainWrite('# second'))
    ])
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected'])
    expect(await readFile(file, 'utf8')).toBe('# first writer')
  })
  it('returns UNKNOWN_STAMP when another writer replaced the content right after our write', async () => {
    const stamp = await guardedWrite(file, '# mine', undefined, async (beforeWrite) => {
      await beforeWrite()
      await writeFile(file, '# mine')
      await writeFile(file, '# someone else, outside the lock')
    })
    expect(stamp).toEqual(UNKNOWN_STAMP)
  })
  it('counts bytes, not characters, for non-ASCII content', async () => {
    const text = '# Tiêu đề tiếng Việt'
    const stamp = await guardedWrite(file, text, undefined, plainWrite(text))
    expect(stamp).not.toEqual(UNKNOWN_STAMP)
  })
})
