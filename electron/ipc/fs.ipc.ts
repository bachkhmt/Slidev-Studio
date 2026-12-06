import { validateFsOperation } from '../utils/fsOperation'
import { readSafeTextFile, assertTextWrite } from '../utils/safeTextFile'
import { ipcMain, shell } from 'electron'
import fs from 'fs-extra'
import chokidar from 'chokidar'
import path from 'path'
import { assertInsideAllowedRootAsync } from '../utils/pathGuard'
import { atomicWriteFile } from '../utils/atomicWrite'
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

function mutationProject(file: string) {
  const project = projectStore.getProjects().find((project) => {
    const relative = path.relative(project.path, file)
    return (
      relative &&
      !relative.startsWith('..') &&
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
  validateFsOperation(op, project.path, path.resolve(source), target && path.resolve(target), {
    symlink,
    entryFiles: project.entryFiles,
    exists: op === 'rename' && !!target && (await fs.pathExists(target))
  })
}

export function registerFsIpc(): void {
  const watchers = new Map<number, { root: string; close: () => Promise<void> }>()
  const watcherVersions = new Map<number, number>()
  const watcherOwners = new Set<number>()
  ipcMain.handle('fs:listDir', async (_event, directory: string) =>
    buildTree(await assertInsideAllowedRootAsync(directory, 'read'), 0, false)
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
      ignored: (file) => file.split(path.sep).some((part) => IGNORED_NAMES.has(part)),
      awaitWriteFinish: { stabilityThreshold: 150, pollInterval: 50 }
    })
    let timer: NodeJS.Timeout | undefined
    const close = async () => {
      if (timer) clearTimeout(timer)
      await watcher.close()
    }
    watchers.set(event.sender.id, { root, close })
    watcher.on('all', (_kind, file) => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        if (!event.sender.isDestroyed()) event.sender.send('fs:changed', { root, path: file })
      }, 150)
    })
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
    await collaborationService.exclusive(
      project.path,
      async () => {
        await collaborationService.assertWritable(project.path, safe, undefined, true)
        await collaborationService.assertWritable(project.path, target, undefined, true)
        if (await fs.pathExists(target)) throw new Error('Tên mới đã tồn tại')
        await fs.rename(safe, target)
        const relative = path.relative(project.path, safe)
        if (project.entryFiles.includes(relative))
          projectStore.updateProject(project.id, {
            entryFiles: project.entryFiles.map((entry) =>
              entry === relative ? path.relative(project.path, target) : entry
            )
          })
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
    readSafeTextFile(await assertInsideAllowedRootAsync(filePath, 'read'))
  )
  ipcMain.handle('fs:openExternal', async (_event, filePath: string) =>
    shell.openPath(await assertInsideAllowedRootAsync(filePath, 'read'))
  )
  ipcMain.handle('fs:listDirectory', async (_event, dir: string): Promise<FileNode[]> => {
    const safe = await assertInsideAllowedRootAsync(dir, 'read')
    const entries = await fs.readdir(safe, { withFileTypes: true })
    return entries
      .filter((e) => !IGNORED_NAMES.has(e.name) && !e.isSymbolicLink())
      .map((e) => ({ name: e.name, path: path.join(safe, e.name), isDirectory: e.isDirectory() }))
      .sort((a, b) => Number(b.isDirectory) - Number(a.isDirectory) || a.name.localeCompare(b.name))
  })
  ipcMain.handle('fs:statFile', async (_event, file: string) => {
    const stat = await fs.stat(await assertInsideAllowedRootAsync(file, 'read'))
    return { mtimeMs: stat.mtimeMs, size: stat.size }
  })
  ipcMain.handle('fs:readFile', async (_event, filePath: string): Promise<string> => {
    return fs.readFile(await assertInsideAllowedRootAsync(filePath, 'read'), 'utf8')
  })

  ipcMain.handle('fs:writeFile', async (_event, filePath: string, content: string): Promise<boolean> => {
    const safePath = await assertInsideAllowedRootAsync(filePath, 'write')
    await assertTextWrite(safePath, content)
    const projects = [...projectStore.getProjects()].sort((a, b) => b.path.length - a.path.length)
    for (const project of projects) {
      const relative = path.relative(project.path, safePath)
      if (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) {
        await collaborationService.writeFile(project.path, safePath, content)
        return true
      }
    }
    await atomicWriteFile(safePath, content)
    return true
  })

  ipcMain.handle('fs:listTree', async (_event, rootPath: string): Promise<FileNode[]> => {
    const safePath = await assertInsideAllowedRootAsync(rootPath, 'read')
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
