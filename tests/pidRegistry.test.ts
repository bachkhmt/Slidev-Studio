import { afterEach, expect, it, vi } from 'vitest'
import fs from 'fs-extra'
import path from 'path'
import os from 'os'
vi.mock('../electron/services/projectStore', () => ({ projectStore: {} }))
import { PidRegistry } from '../electron/services/pidRegistry'
let root: string
afterEach(async () => {
  if (root) await fs.remove(root)
})
it('recovers malformed records, deduplicates PIDs and ignores invalid process IDs', async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-pid-'))
  const file = path.join(root, 'running.json'),
    registry = new PidRegistry(file)
  await fs.writeFile(file, '{invalid')
  expect(registry.list()).toEqual([])
  const entry = { pid: 99, appPid: 88, port: 3030, projectId: 'p', startedAt: 'now', cmdHint: 'slidev' }
  registry.add(entry)
  registry.add({ ...entry, port: 3031 })
  expect(registry.list()).toEqual([{ ...entry, port: 3031 }])
  await fs.writeJson(file, { entries: [entry, { ...entry, pid: '1; arbitrary-command' }] })
  expect(registry.list()).toEqual([entry])
  registry.remove(99)
  expect(registry.list()).toEqual([])
  expect((await fs.readdir(root)).filter((name) => name.includes('.tmp-'))).toHaveLength(0)
})
