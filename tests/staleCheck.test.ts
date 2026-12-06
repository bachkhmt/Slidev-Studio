import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assertStamp, readStamp } from '../electron/utils/staleCheck'

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'stale-check-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('staleCheck', () => {
  it('readStamp returns mtimeMs and size', async () => {
    const file = join(dir, 'a.md')
    await writeFile(file, 'hello')
    const stamp = await readStamp(file)
    expect(stamp.size).toBe(5)
    expect(stamp.mtimeMs).toBeGreaterThan(0)
  })
  it('assertStamp passes when the stamp matches', async () => {
    const file = join(dir, 'a.md')
    await writeFile(file, 'hello')
    await expect(assertStamp(file, await readStamp(file))).resolves.toBeUndefined()
  })
  it('assertStamp is skipped without an expected stamp, even for a missing file', async () => {
    await expect(assertStamp(join(dir, 'missing.md'))).resolves.toBeUndefined()
    await expect(assertStamp(join(dir, 'missing.md'), undefined)).resolves.toBeUndefined()
  })
  it('assertStamp throws STALE_FILE when mtime differs', async () => {
    const file = join(dir, 'a.md')
    await writeFile(file, 'hello')
    const stamp = await readStamp(file)
    const later = new Date(stamp.mtimeMs + 5000)
    await utimes(file, later, later)
    await expect(assertStamp(file, stamp)).rejects.toThrow(/^STALE_FILE/)
  })
  it('assertStamp throws STALE_FILE when size differs', async () => {
    const file = join(dir, 'a.md')
    await writeFile(file, 'hello')
    const stamp = await readStamp(file)
    await writeFile(file, 'hello world')
    const old = new Date(stamp.mtimeMs)
    await utimes(file, old, old)
    await expect(assertStamp(file, stamp)).rejects.toThrow(/^STALE_FILE/)
  })
  it('assertStamp throws STALE_FILE when the file no longer exists', async () => {
    const file = join(dir, 'gone.md')
    await expect(assertStamp(file, { mtimeMs: 1, size: 1 })).rejects.toThrow(/^STALE_FILE/)
  })
})
