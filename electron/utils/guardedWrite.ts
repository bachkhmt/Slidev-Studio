import type { FileStamp } from '../../shared/documents'
import { withFileLock } from './fileMutex'
import { assertStamp, readStamp } from './staleCheck'

/** A stamp no real file can have: the next save that carries it is refused as STALE. */
export const UNKNOWN_STAMP: FileStamp = Object.freeze({ mtimeMs: -1, size: -1 })

/**
 * Compare-and-swap write. Under the per-file lock: `write` must call `beforeWrite` right
 * before it touches the disk (that throws STALE_FILE when the file no longer matches
 * `expected`), then the new stamp is read back. If the size on disk is not what we wrote,
 * a writer that does not take the lock got in between; we return UNKNOWN_STAMP so the
 * caller's next save surfaces a conflict instead of adopting that writer's version.
 */
export function guardedWrite(
  file: string,
  content: string,
  expected: FileStamp | undefined,
  write: (beforeWrite: () => Promise<void>) => Promise<void>
): Promise<FileStamp> {
  return withFileLock(file, async () => {
    await write(() => assertStamp(file, expected))
    const stamp = await readStamp(file).catch(() => UNKNOWN_STAMP)
    return stamp.size === Buffer.byteLength(content, 'utf8') ? stamp : UNKNOWN_STAMP
  })
}
