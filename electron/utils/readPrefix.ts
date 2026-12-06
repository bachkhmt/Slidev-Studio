import fs from 'fs-extra'
export async function readPrefix(file: string, bytes = 8192): Promise<string> {
  const handle = await fs.promises.open(file, 'r')
  try {
    const data = Buffer.alloc(bytes)
    const result = await handle.read(data, 0, bytes, 0)
    return data.subarray(0, result.bytesRead).toString('utf8')
  } finally {
    await handle.close()
  }
}
