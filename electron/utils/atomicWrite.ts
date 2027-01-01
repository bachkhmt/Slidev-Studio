import fs from 'fs-extra'
import path from 'path'
import { randomUUID } from 'crypto'

const pendingWrites = new Map<string, Promise<void>>()

function writeKey(filePath: string): string {
  const resolved = path.resolve(filePath)
  return process.platform === 'win32' || process.platform === 'darwin' ? resolved.toLowerCase() : resolved
}

async function renameWithRetry(from: string, to: string): Promise<void> {
  const delays = [20, 50, 100]
  for (let attempt = 0; ; attempt += 1) {
    try {
      await fs.rename(from, to)
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code
      if (process.platform !== 'win32' || (code !== 'EPERM' && code !== 'EBUSY') || attempt >= delays.length) {
        throw error
      }
      await new Promise((resolve) => setTimeout(resolve, delays[attempt]))
    }
  }
}

export async function atomicWriteFile(
  filePath: string,
  content: string,
  options?: { mode?: number }
): Promise<void> {
  const safePath = path.resolve(filePath)
  const key = writeKey(safePath)
  const previous = pendingWrites.get(key) || Promise.resolve()
  const write = previous.catch(() => {}).then(async () => {
    await fs.ensureDir(path.dirname(safePath))
    const tempPath = `${safePath}.${randomUUID()}.tmp`
    try {
      await fs.writeFile(tempPath, content, {
        encoding: 'utf8',
        ...(options?.mode !== undefined ? { mode: options.mode } : {})
      })
      if (options?.mode !== undefined && process.platform !== 'win32') {
        await fs.chmod(tempPath, options.mode)
      }
      await renameWithRetry(tempPath, safePath)
    } catch (error) {
      await fs.remove(tempPath).catch(() => {})
      throw error
    }
  })
  pendingWrites.set(key, write)
  try {
    await write
  } finally {
    if (pendingWrites.get(key) === write) pendingWrites.delete(key)
  }
}
