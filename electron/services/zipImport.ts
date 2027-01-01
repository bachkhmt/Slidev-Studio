import fs from 'fs-extra'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { unzipSync, type Unzipped } from 'fflate'
import type { ProjectRegistry } from './projectRegistry'

export interface ImportLimits {
  zipBytes: number
  entries: number
  totalBytes: number
}
const LIMITS: ImportLimits = { zipBytes: 100 * 1024 * 1024, entries: 5000, totalBytes: 300 * 1024 * 1024 }
const UNSAFE = 'File .zip chứa đường dẫn không an toàn nên không được nhập.'
type Store = Pick<ProjectRegistry, 'validateSlidevFolder' | 'addProjectFromFolder'>

// Folders that could carry git hooks/config or fake Studio build output are never written.
function skipped(segment: string) {
  const name = segment.toLowerCase()
  return (
    /^(\.git|git~\d)[ .]*$/.test(name) || name === '__macosx' || name === '.ds_store' || name.startsWith('.studio-')
  )
}

function segments(name: string): string[] | undefined {
  if (name.startsWith('/') || /[\\:\x00-\x1f]/.test(name)) throw new Error(UNSAFE)
  const parts = name.split('/').filter((part) => part && part !== '.')
  if (parts.includes('..')) throw new Error(UNSAFE)
  if (name.endsWith('/') || !parts.length || parts.some(skipped)) return
  return parts
}

async function read(zipPath: string, limits: ImportLimits) {
  if ((await fs.stat(zipPath)).size > limits.zipBytes) throw new Error('File .zip quá lớn.')
  const data = await fs.readFile(zipPath)
  let count = 0,
    total = 0,
    refused: Error | undefined
  let files: Unzipped
  try {
    files = unzipSync(data, {
      // Runs before an entry is inflated, and fflate allocates only the declared size.
      filter: (file) => {
        if (++count > limits.entries) refused = new Error('File .zip có quá nhiều tệp.')
        else if ((total += Math.max(file.size, file.originalSize)) > limits.totalBytes)
          refused = new Error('Nội dung giải nén quá lớn.')
        if (refused) throw refused
        return !!segments(file.name)
      }
    })
  } catch (error) {
    if (refused || (error as Error).message === UNSAFE) throw error
    throw new Error('File .zip bị hỏng, có mật khẩu hoặc dùng kiểu nén không được hỗ trợ.')
  }
  const entries = Object.entries(files).map(([name, bytes]) => ({ parts: segments(name)!, bytes }))
  // A downloaded project is often wrapped in one folder.
  const top = entries[0]?.parts[0]
  if (entries.every((entry) => entry.parts.length > 1 && entry.parts[0] === top))
    for (const entry of entries) entry.parts.shift()
  // A "HEAD" file is what makes git treat a folder as a repository with its own config (refs may sit
  // elsewhere through "commondir"), and a LaTeX project has no use for one.
  if (entries.some((entry) => /^head[ .]*$/i.test(entry.parts.at(-1)!))) throw new Error(UNSAFE)
  return entries
}

async function claim(staging: string, parent: string, zipPath: string) {
  const base =
    path
      .basename(zipPath)
      .replace(/\.zip$/i, '')
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
      .replace(/^[ .-]+|[ .]+$/g, '')
      .slice(0, 100) || 'overleaf-project'
  for (let n = 1; n < 1000; n++) {
    const target = path.join(parent, n === 1 ? base : `${base} (${n})`)
    // rename() would silently replace an empty folder, so anything present counts as taken.
    if (await fs.lstat(target).catch(() => null)) continue
    try {
      await fs.rename(staging, target)
      return target
    } catch (error) {
      if (!['EEXIST', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code || '')) throw error
    }
  }
  throw new Error('Không tìm được tên thư mục trống để giải nén.')
}

/** Extracts a LaTeX project beside its zip and registers it. Leaves nothing behind on failure. */
export async function importLatexZip(zipPath: string, store: Store, limits?: Partial<ImportLimits>) {
  const parent = path.dirname(zipPath)
  const staging = path.join(parent, `.studio-import-${randomUUID()}`)
  let created: string | undefined
  try {
    const entries = await read(zipPath, { ...LIMITS, ...limits })
    await fs.mkdir(staging)
    created = staging
    for (const { parts, bytes } of entries) {
      const file = path.join(staging, ...parts)
      await fs.ensureDir(path.dirname(file))
      await fs.writeFile(file, bytes, { flag: 'wx' })
    }
    const validation = await store.validateSlidevFolder(staging)
    if (!validation.valid || validation.kind !== 'latex')
      throw new Error('File .zip không có tệp .tex chứa \\documentclass ở thư mục gốc.')
    created = await claim(staging, parent, zipPath)
    return await store.addProjectFromFolder(created)
  } catch (error) {
    if (created) await fs.remove(created).catch(() => {})
    if (['EACCES', 'EPERM', 'EROFS'].includes((error as NodeJS.ErrnoException).code || ''))
      throw new Error('Không ghi được vào thư mục chứa file .zip. Hãy chuyển file .zip sang chỗ khác rồi thử lại.')
    throw error
  }
}
