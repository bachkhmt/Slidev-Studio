import { validateFsOperation } from '../utils/fsOperation'
import { readSafeTextFile, assertTextWrite } from '../utils/safeTextFile'
import { ipcMain, shell } from 'electron'
import fs from 'fs-extra'
import chokidar from 'chokidar'
import path from 'path'
import { randomUUID } from 'crypto'
import { assertInsideAllowedRootAsync } from '../utils/pathGuard'
import { samePath } from '../utils/path'
import { atomicWriteFile } from '../utils/atomicWrite'
import { guardedWrite } from '../utils/guardedWrite'
import { createPathBatcher } from '../utils/pathBatcher'
import { isFileStamp } from '../utils/staleCheck'
import type { FileStamp } from '../../shared/documents'
import { projectStore } from '../services/projectStore'
import { collaborationService } from '../services/collabRuntime'

export interface FileNode {
  name: string
  path: string
  isDirectory: boolean
  children?: FileNode[]
}

const IGNORED_NAMES = new Set(['node_modules', '.git', 'dist', '.DS_Store', '.slidev', '.output', '.temp', '.studio-latex', '.studio-report'])

async function buildTree(dirPath: string, depth = 0, recursive = true): Promise<FileNode[]> {
  if (depth > 6) return []
  const entries = await fs.readdir(dirPath, { withFileTypes: true })
  const nodes: FileNode[] = []

  for (const entry of entries) {
    if (IGNORED_NAMES.has(entry.name)) continue
    const fullPath = path.join(dirPath, entry.name)

    if (entry.isDirectory()) {
      const children = recursive ? await buildTree(fullPath, depth + 1) : undefined
      nodes.push({
        name: entry.name,
        path: fullPath,
        isDirectory: true,
        children
      })
    } else {
      nodes.push({
        name: entry.name,
        path: fullPath,
        isDirectory: false
      })
    }
  }

  // Sort: directories first, then alphabetical
  return nodes.sort((a, b) => {
    if (a.isDirectory && !b.isDirectory) return -1
    if (!a.isDirectory && b.isDirectory) return 1
    return a.name.localeCompare(b.name)
  })
}

const ATOMIC_TMP_PATTERN = /\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/i

export function shouldIgnoreWatchedPath(root: string, file: string): boolean {
  const normRoot = root.replace(/\\/g, '/').replace(/\/+$/, '')
  const normFile = file.replace(/\\/g, '/')
  const compareRoot = process.platform === 'win32' || process.platform === 'darwin' ? normRoot.toLowerCase() : normRoot
  const compareFile = process.platform === 'win32' || process.platform === 'darwin' ? normFile.toLowerCase() : normFile
  if (compareFile === compareRoot) return false
  if (!compareFile.startsWith(`${compareRoot}/`)) return false
  const relative = normFile.slice(normRoot.length + 1)
  if (!relative) return false
  const parts = relative.split('/')
  if (parts.some((part) => IGNORED_NAMES.has(part))) return true
  return ATOMIC_TMP_PATTERN.test(parts[parts.length - 1] || '')
}

function mutationProject(file: string) {
  const projects = [...projectStore.getProjects()].sort((a, b) => b.path.length - a.path.length)
  const project = projects.find((project) => {
    const relative = path.relative(project.path, file)
    return (
      relative &&
      relative !== '..' &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative) &&
      !relative.split(path.sep).some((part) => IGNORED_NAMES.has(part))
    )
  })
  if (!project) throw new Error('Không được thay đổi thư mục gốc hoặc tệp nội bộ của dự án')
  return project
}
async function checkMutation(
  op: 'create' | 'rename' | 'trash',
  project: { path: string; entryFiles: string[] },
  source: string,
  target?: string
) {
  let cursor = path.resolve(source)
  let symlink = false
  while (cursor !== path.resolve(project.path)) {
    if ((await fs.lstat(cursor).catch(() => null))?.isSymbolicLink()) symlink = true
    const parent = path.dirname(cursor)
    if (parent === cursor) break
    cursor = parent
  }
  const caseOnlyRename = op === 'rename' && !!target && samePath(source, target) && path.basename(source) !== path.basename(target)
  validateFsOperation(op, project.path, path.resolve(source), target && path.resolve(target), {
    symlink,
    entryFiles: project.entryFiles,
    exists: op === 'rename' && !!target && !caseOnlyRename && (await fs.pathExists(target))
  })
}

export function registerFsIpc(): void {
  const watchers = new Map<number, { root: string; close: () => Promise<void> }>()
  const watcherVersions = new Map<number, number>()
  const watcherOwners = new Set<number>()
  ipcMain.handle('fs:listDir', async (_event, directory: string) =>
    buildTree(await assertInsideAllowedRootAsync(directory, 'project'), 0, false)
  )
  ipcMain.handle('fs:watch', async (event, directory: string) => {
    const id = event.sender.id,
      version = (watcherVersions.get(id) || 0) + 1
    watcherVersions.set(id, version)
    await watchers.get(id)?.close()
    const root = await assertInsideAllowedRootAsync(directory, 'project')
    if (watcherVersions.get(id) !== version || event.sender.isDestroyed()) return
    const watcher = chokidar.watch(root, {
      ignoreInitial: true,
      ignored: (file) => shouldIgnoreWatchedPath(root, file),
      awaitWriteFinish: { stabilityThreshold: 150, pollInterval: 50 }
    })
    // Collect every path in the debounce window; emitting only the last one drops changes.
    const batch = createPathBatcher(150, (paths) => {
      if (!event.sender.isDestroyed()) event.sender.send('fs:changed', { root, path: paths[paths.length - 1], paths })
    })
    const close = async () => {
      batch.dispose()
      await watcher.close()
    }
    watchers.set(event.sender.id, { root, close })
    watcher.on('all', (_kind, file) => batch.add(file))
    if (!watcherOwners.has(id)) {
      watcherOwners.add(id)
      event.sender.once('destroyed', () => {
        watcherVersions.delete(id)
        watcherOwners.delete(id)
        const current = watchers.get(id)
        watchers.delete(id)
        void current?.close()
      })
    }
  })
  ipcMain.handle('fs:unwatch', async (event) => {
    const id = event.sender.id,
      version = (watcherVersions.get(id) || 0) + 1
    watcherVersions.set(id, version)
    const current = watchers.get(id)
    await current?.close()
    if (watchers.get(id) === current) watchers.delete(id)
  })
  // Watches the exact files open in the editor, independent of the file-tree root, so
  // external edits (agents, other tools) reach every open document in every project.
  const documentWatchers = new Map<number, { version: number; close: () => Promise<void> }>()
  const documentWatcherOwners = new Set<number>()
  // Monotonic across all calls: a per-entry counter would restart after the entry is
  // deleted and let a slow, superseded call install a second watcher.
  let documentWatchVersion = 0
  ipcMain.handle('fs:watchDocuments', async (event, paths: unknown) => {
    const id = event.sender.id
    const version = ++documentWatchVersion
    const previous = documentWatchers.get(id)
    documentWatchers.set(id, { version, close: async () => {} })
    await previous?.close()
    const requested = Array.isArray(paths) ? paths.filter((p): p is string => typeof p === 'string') : []
    const resolved = await Promise.all(
      requested.map(async (p) => [await assertInsideAllowedRootAsync(p, 'project').catch(() => null), p] as const)
    )
    if (documentWatchers.get(id)?.version !== version || event.sender.isDestroyed()) return
    // Report changes with the renderer's own spelling of each path.
    const byCanonical = new Map<string, string>()
    for (const [canonical, original] of resolved) if (canonical) byCanonical.set(canonical, original)
    const safe = [...byCanonical.keys()]
    if (!safe.length) {
      documentWatchers.delete(id)
      return
    }
    const watcher = chokidar.watch(safe, {
      ignoreInitial: true,
      awaitWriteFinish: { stabilityThreshold: 150, pollInterval: 50 }
    })
    const batch = createPathBatcher(150, (changed) => {
      if (!event.sender.isDestroyed()) event.sender.send('fs:documents-changed', { paths: changed })
    })
    watcher.on('all', (_kind, file) => batch.add(byCanonical.get(file) ?? file))
    const close = async () => {
      batch.dispose()
      await watcher.close()
    }
    if (documentWatchers.get(id)?.version !== version) {
      await close()
      return
    }
    documentWatchers.set(id, { version, close })
    if (!documentWatcherOwners.has(id)) {
      documentWatcherOwners.add(id)
      event.sender.once('destroyed', () => {
        documentWatcherOwners.delete(id)
        const current = documentWatchers.get(id)
        documentWatchers.delete(id)
        void current?.close()
      })
    }
  })
  ipcMain.handle('fs:create', async (_event, file: string, directory: boolean) => {
    const safe = await assertInsideAllowedRootAsync(file, 'write'),
      project = mutationProject(safe)
    await checkMutation('create', project, file)
    await collaborationService.exclusive(
      project.path,
      async () => {
        await collaborationService.assertWritable(project.path, safe, directory ? undefined : '', true)
        if (directory) await fs.mkdir(safe)
        else await fs.writeFile(safe, '', { flag: 'wx' })
      },
      true
    )
  })
  ipcMain.handle('fs:rename', async (_event, file: string, destination: string) => {
    const safe = await assertInsideAllowedRootAsync(file, 'write'),
      target = await assertInsideAllowedRootAsync(destination, 'write')
    const project = mutationProject(safe)
    await checkMutation('rename', project, file, destination)
    if (mutationProject(target).id !== project.id) throw new Error('Chỉ đổi tên bên trong cùng dự án')
    const relative = path.relative(project.path, safe)
    const nextRelative = path.relative(project.path, target)
    const isEntryFile = project.entryFiles.includes(relative)
    if (isEntryFile) {
      const requiredExt = project.kind === 'latex' ? '.tex' : '.md'
      if (
        !nextRelative.toLowerCase().endsWith(requiredExt) ||
        /[\\/]|\.\./.test(nextRelative) ||
        nextRelative.startsWith('-')
      ) {
        throw new Error(`Tên tệp chính phải nằm ở thư mục gốc, không bắt đầu bằng "-" và có đuôi ${requiredExt}`)
      }
    }
    const isCaseOnly = samePath(safe, target) && path.basename(safe) !== path.basename(target)
    await collaborationService.exclusive(
      project.path,
      async () => {
        await collaborationService.assertWritable(project.path, safe, undefined, true)
        await collaborationService.assertWritable(project.path, target, undefined, true)
        if (
          project.kind === 'latex' &&
          isEntryFile &&
          (await import('../services/reportManager')).reportManager.status(project.id).state === 'compiling'
        )
          throw new Error('Không thể đổi tên tệp chính khi đang biên dịch.')
        if (!isCaseOnly && (await fs.pathExists(target))) throw new Error('Tên mới đã tồn tại')
        if (isCaseOnly) {
          const tempName = `${safe}.${randomUUID()}.tmp`
          await fs.rename(safe, tempName)
          try {
            await fs.rename(tempName, target)
          } catch (error) {
            await fs.rename(tempName, safe).catch(() => {})
            throw error
          }
        } else {
          await fs.rename(safe, target)
        }
        if (isEntryFile) {
          if (project.kind === 'latex' || project.kind === 'markdown-report') {
            const manifestPath = path.join(project.path, 'studio-report.json')
            if (await fs.pathExists(manifestPath)) {
              const manifest = await fs.readJson(manifestPath).catch(() => null)
              if (manifest && typeof manifest === 'object' && manifest.mainFile === relative) {
                await atomicWriteFile(manifestPath, `${JSON.stringify({ ...manifest, mainFile: nextRelative }, null, 2)}\n`)
              }
            }
          }
          projectStore.updateProject(project.id, {
            entryFiles: project.entryFiles.map((entry) => (entry === relative ? nextRelative : entry))
          })
        }
      },
      true
    )
  })
  ipcMain.handle('fs:trash', async (_event, file: string) => {
    const safe = await assertInsideAllowedRootAsync(file, 'write'),
      project = mutationProject(safe)
    await checkMutation('trash', project, file)
    await collaborationService.exclusive(
      project.path,
      async () => {
        await collaborationService.assertWritable(project.path, safe, undefined, true)
        await shell.trashItem(safe)
      },
      true
    )
  })
  ipcMain.handle('fs:readFileSafe', async (_event, filePath: string) =>
    readSafeTextFile(await assertInsideAllowedRootAsync(filePath, 'project'))
  )
  ipcMain.handle('fs:listDirectory', async (_event, dir: string): Promise<FileNode[]> => {
    const safe = await assertInsideAllowedRootAsync(dir, 'project')
    const entries = await fs.readdir(safe, { withFileTypes: true })
    return entries
      .filter((e) => !IGNORED_NAMES.has(e.name) && !e.isSymbolicLink())
      .map((e) => ({ name: e.name, path: path.join(safe, e.name), isDirectory: e.isDirectory() }))
      .sort((a, b) => Number(b.isDirectory) - Number(a.isDirectory) || a.name.localeCompare(b.name))
  })
  ipcMain.handle('fs:statFile', async (_event, file: string) => {
    const stat = await fs.stat(await assertInsideAllowedRootAsync(file, 'project'))
    return { mtimeMs: stat.mtimeMs, size: stat.size }
  })
  ipcMain.handle('fs:readFile', async (_event, filePath: string): Promise<string> => {
    return fs.readFile(await assertInsideAllowedRootAsync(filePath, 'project'), 'utf8')
  })

  ipcMain.handle(
    'fs:writeFile',
    async (_event, filePath: string, content: string, expectedStamp?: unknown): Promise<FileStamp> => {
      const safePath = await assertInsideAllowedRootAsync(filePath, 'write')
      const expected = isFileStamp(expectedStamp) ? expectedStamp : undefined
      const projects = [...projectStore.getProjects()].sort((a, b) => b.path.length - a.path.length)
      const project = projects.find((item) => {
        const relative = path.relative(item.path, safePath)
        return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
      })
      if (project) {
        const relative = path.relative(project.path, safePath)
        if (!relative || relative.split(path.sep).some((part) => IGNORED_NAMES.has(part))) {
          throw new Error('Không được ghi vào thư mục nội bộ của dự án')
        }
      }
      // Stamp comparison, text validation, and write happen under one per-file lock (compare-and-swap).
      return guardedWrite(safePath, content, expected, async (beforeWrite) => {
        const validateAndCheck = async () => {
          await assertTextWrite(safePath, content)
          await beforeWrite()
        }
        if (project) await collaborationService.writeFile(project.path, safePath, content, validateAndCheck)
        else {
          await validateAndCheck()
          await atomicWriteFile(safePath, content)
        }
      })
    }
  )

  ipcMain.handle('fs:listTree', async (_event, rootPath: string): Promise<FileNode[]> => {
    const safePath = await assertInsideAllowedRootAsync(rootPath, 'project')
    if (!fs.existsSync(safePath)) return []
    return buildTree(safePath)
  })

  ipcMain.handle('fs:showInFolder', async (_event, fullPath: string): Promise<void> => {
    const safePath = await assertInsideAllowedRootAsync(fullPath, 'read')
    if (fs.existsSync(safePath)) {
      shell.showItemInFolder(safePath)
    }
  })
}
