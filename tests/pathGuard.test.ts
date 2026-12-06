import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs-extra'
import { realpathSync } from 'node:fs'
import path from 'path'
import os from 'os'
const roots = vi.hoisted(() => ({ project: '', config: '' }))
vi.mock('../electron/services/projectStore', () => ({
  projectStore: { getProjects: () => [{ path: roots.project }], getConfigDir: () => roots.config }
}))
import {
  assertInsideAllowedRoot,
  assertInsideAllowedRootAsync,
  assertRegisteredProjectRoot
} from '../electron/utils/pathGuard'
const dirs: string[] = []
function setup() {
  // Native realpath matches the guard and expands Windows 8.3 short names (RUNNER~1).
  const dir = realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'studio-path-')))
  dirs.push(dir)
  roots.project = path.join(dir, 'project')
  roots.config = path.join(dir, 'config')
  fs.ensureDirSync(roots.project)
  fs.ensureDirSync(roots.config)
  return dir
}
afterEach(() => {
  dirs.splice(0).forEach((dir) => fs.removeSync(dir))
})
describe('registered filesystem boundaries', () => {
  it('allows project files and missing descendants, rejects traversal and similar prefixes', async () => {
    const dir = setup(),
      file = path.join(roots.project, 'nested', 'slides.md')
    expect(assertInsideAllowedRoot(file, 'write')).toBe(file)
    expect(await assertInsideAllowedRootAsync(file, 'write')).toBe(file)
    for (const outside of [path.join(roots.project, '..', 'secret'), path.join(dir, 'project-other', 'secret')]) {
      expect(() => assertInsideAllowedRoot(outside, 'write')).toThrow(/ngoài/)
      await expect(assertInsideAllowedRootAsync(outside, 'write')).rejects.toThrow(/ngoài/)
    }
    expect(assertRegisteredProjectRoot(roots.project)).toBe(roots.project)
    expect(() => assertRegisteredProjectRoot(path.dirname(roots.project))).toThrow()
  })
  it('permits reading config but prevents writing config', async () => {
    setup()
    const file = path.join(roots.config, 'projects.json')
    expect(assertInsideAllowedRoot(file, 'read')).toBe(file)
    await expect(assertInsideAllowedRootAsync(file, 'write')).rejects.toThrow()
    expect(() => assertInsideAllowedRoot(file, 'project')).toThrow()
  })
  it.skipIf(process.platform === 'win32')(
    'resolves escaping symlinks including new files under a linked ancestor',
    async () => {
      const dir = setup(),
        outside = path.join(dir, 'outside')
      await fs.ensureDir(outside)
      await fs.symlink(outside, path.join(roots.project, 'link'), 'dir')
      const target = path.join(roots.project, 'link', 'new.md')
      expect(() => assertInsideAllowedRoot(target, 'write')).toThrow()
      await expect(assertInsideAllowedRootAsync(target, 'write')).rejects.toThrow()
    }
  )
})
