import fs from 'fs-extra'
import path from 'path'
import { createHash } from 'node:crypto'
export const MAX_TEXT_BYTES = 2 * 1024 * 1024
export type SafeFileResult =
  | { kind: 'text'; size: number; content: string; diskHash?: string }
  | { kind: 'binary' | 'too-large'; size: number; content?: undefined }
const BINARY = /\.(png|jpe?g|gif|webp|avif|ico|pdf|zip|gz|7z|woff2?|ttf|otf|mp[34]|mov|webm|exe|dll|icns)$/i
export async function readSafeTextFile(file: string, hash = false): Promise<SafeFileResult> {
  const handle = await fs.promises.open(file, 'r')
  try {
    const stat = await handle.stat()
    if (!stat.isFile()) throw new Error('Đường dẫn không phải là tệp')
    if (BINARY.test(path.basename(file))) return { kind: 'binary', size: stat.size }
    if (stat.size > MAX_TEXT_BYTES) return { kind: 'too-large', size: stat.size }
    const data = await handle.readFile()
    if (data.length > MAX_TEXT_BYTES) return { kind: 'too-large', size: data.length }
    if (data.subarray(0, 8192).includes(0)) return { kind: 'binary', size: data.length }
    try {
      return {
        kind: 'text',
        size: data.length,
        content: new TextDecoder('utf-8', { fatal: true, ignoreBOM: hash }).decode(data),
        ...(hash ? { diskHash: createHash('sha256').update(data).digest('hex') } : {})
      }
    } catch {
      return { kind: 'binary', size: data.length }
    }
  } finally {
    await handle.close()
  }
}
export async function assertTextWrite(file: string, content: unknown): Promise<void> {
  if (typeof content !== 'string' || Buffer.byteLength(content) > MAX_TEXT_BYTES)
    throw new Error('Nội dung văn bản vượt giới hạn 2 MB hoặc không hợp lệ')
  if (await fs.pathExists(file)) {
    if ((await readSafeTextFile(file)).kind !== 'text')
      throw new Error('Không được ghi đè tệp nhị phân hoặc quá lớn bằng editor')
  } else if (BINARY.test(file)) throw new Error('Editor chỉ được tạo tệp văn bản')
}
