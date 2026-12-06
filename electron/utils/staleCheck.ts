import fs from 'fs-extra'
import { STALE_FILE_ERROR, type FileStamp } from '../../shared/documents'

export async function readStamp(file: string): Promise<FileStamp> {
  const stat = await fs.stat(file)
  return { mtimeMs: stat.mtimeMs, size: stat.size }
}

export function isFileStamp(value: unknown): value is FileStamp {
  const stamp = value as FileStamp | undefined
  return (
    !!stamp &&
    typeof stamp === 'object' &&
    Number.isFinite(stamp.mtimeMs) &&
    Number.isFinite(stamp.size)
  )
}

/** Throws STALE_FILE when the file on disk no longer matches the stamp the writer last saw. */
export async function assertStamp(file: string, expected?: FileStamp): Promise<void> {
  if (!expected) return
  let current: FileStamp
  try {
    current = await readStamp(file)
  } catch {
    throw new Error(`${STALE_FILE_ERROR}: tệp đã bị xoá hoặc di chuyển bên ngoài (${file})`)
  }
  if (current.mtimeMs !== expected.mtimeMs || current.size !== expected.size)
    throw new Error(`${STALE_FILE_ERROR}: tệp đã có thay đổi bên ngoài (${file})`)
}
