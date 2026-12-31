import path from 'node:path'
import { createHash } from 'node:crypto'
import fs from 'fs-extra'
import { dataDir } from '../utils/dataDir'
import type { SystemEngine } from './latexEngine'

// latexmk records the output path in its dependency database. Use a stable
// directory outside the source tree, and commit it only after publication.
export async function beginLatexBuild(
  root: string,
  entry: string,
  engine: SystemEngine,
  installation: string,
  clean: boolean
) {
  const parent = path.join(dataDir(), 'latexmk-cache')
  await fs.ensureDir(parent, { mode: 0o700 })
  if (!(await fs.lstat(parent)).isDirectory()) throw new Error('Thư mục cache TeX Live không hợp lệ.')
  const key = createHash('sha256')
    .update(JSON.stringify([root, entry, engine, installation]))
    .digest('hex')
  const dir = path.join(parent, key)
  const marker = path.join(parent, key + '.ready')
  const incremental =
    !clean &&
    (await fs.lstat(dir).catch(() => null))?.isDirectory() &&
    (await fs.lstat(marker).catch(() => null))?.isFile()
  await fs.rm(marker, { force: true })
  if (!incremental) await fs.remove(dir)
  await fs.ensureDir(dir, { mode: 0o700 })
  return {
    dir,
    mode: incremental ? ('incremental' as const) : ('clean' as const),
    commit: () => fs.writeFile(marker, '', { flag: 'wx' })
  }
}
