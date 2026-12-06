import fs from 'fs-extra'
import path from 'path'
import { v4 as uuidv4 } from 'uuid'
import { execa } from 'execa'
import { validateGitUrl } from '../utils/gitUrl'
import { canonicalPath, samePath } from '../utils/path'
import { portAllocator } from './portFinder'
import type { ProjectItem, ProjectStore, StoreData } from './projectStore'
export class ProjectCloner {
  constructor(
    private readData: () => StoreData,
    private save: () => void,
    private store: ProjectStore
  ) {}
  private get data(): StoreData {
    return this.readData()
  }
  private validateSlidevFolder = (folder: string) => this.store.validateSlidevFolder(folder)
  private addProjectFromFolder = (folder: string, trusted: boolean) => this.store.addProjectFromFolder(folder, trusted)
  public async cloneFromGit(url: string, targetDir: string): Promise<ProjectItem> {
    if (!validateGitUrl(url))
      throw new Error('URL Git không hợp lệ. Chỉ chấp nhận HTTPS, SSH hoặc dạng git@host:owner/repo.git.')
    // Check git installed
    try {
      await execa('git', ['--version'])
    } catch {
      throw new Error('Chưa cài Git trên máy hoặc không tìm thấy lệnh `git`. Vui lòng cài đặt Git trước.')
    }

    if (!fs.existsSync(targetDir)) {
      await fs.mkdirp(targetDir)
    }

    // Derive repo name from git url
    const sourcePath = url.startsWith('git@') ? url.split(':').pop() : new URL(url).pathname
    const repoName =
      sourcePath
        ?.replace(/\/$/, '')
        .split('/')
        .pop()
        ?.replace(/\.git$/, '') || 'slidev-project'
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(repoName) || repoName === '.' || repoName === '..')
      throw new Error('Tên repository trong URL Git không hợp lệ.')
    const resolvedTarget = path.resolve(targetDir)
    const destPath = path.resolve(resolvedTarget, repoName)
    const relative = path.relative(resolvedTarget, destPath)
    if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
      throw new Error('Đường dẫn repository nằm ngoài thư mục đích.')

    if (fs.existsSync(destPath)) {
      throw new Error(`Thư mục đích "${destPath}" đã tồn tại. Vui lòng chọn tên khác hoặc xoá thư mục cũ.`)
    }

    try {
      const { githubService } = await import('./collabRuntime')
      const { CollabGit } = await import('./collabGit')
      const credentials = /^https:\/\/github\.com\//.test(url) ? await githubService.getCredentials() : undefined
      await new CollabGit(resolvedTarget, credentials).run(['clone', '--', url, destPath], true)
    } catch (error) {
      if (fs.existsSync(destPath)) await fs.remove(destPath)
      throw error
    }

    const project = await this.addProjectFromFolder(destPath, false)
    project.gitUrl = url
    this.save()
    return project
  }

  public async cloneProject(id: string, targetDir: string, activePort?: number): Promise<ProjectItem> {
    const source = this.data.projects.find((project) => project.id === id)
    if (!source) throw new Error('Không tìm thấy dự án cần sao chép.')

    const sourcePath = canonicalPath(source.path)
    const parentPath = canonicalPath(targetDir)
    if (!fs.existsSync(parentPath) || !(await fs.stat(parentPath)).isDirectory()) {
      throw new Error('Thư mục lưu bản sao không tồn tại hoặc không hợp lệ.')
    }
    const relativeToSource = path.relative(sourcePath, parentPath)
    if (
      !relativeToSource ||
      (relativeToSource !== '..' && !relativeToSource.startsWith(`..${path.sep}`) && !path.isAbsolute(relativeToSource))
    ) {
      throw new Error('Hãy chọn thư mục lưu bản sao nằm ngoài thư mục dự án gốc.')
    }

    const sourceValidation = await this.validateSlidevFolder(sourcePath)
    if (!sourceValidation.valid) throw new Error(sourceValidation.reason || 'Dự án gốc không còn hợp lệ.')

    const originalName = path.basename(sourcePath)
    const safeBase = originalName.slice(0, 180)
    let suffix = 1
    let destinationPath = ''
    while (suffix < 1000) {
      const copyName = suffix === 1 ? `${safeBase}-copy` : `${safeBase}-copy-${suffix}`
      const candidate = path.join(parentPath, copyName)
      const alreadyRegistered = this.data.projects.some((project) => samePath(project.path, candidate))
      if (!alreadyRegistered && !fs.existsSync(candidate)) {
        destinationPath = candidate
        break
      }
      suffix += 1
    }
    if (!destinationPath) throw new Error('Không thể tạo tên thư mục bản sao duy nhất.')

    if (sourceValidation.kind === 'latex' || sourceValidation.kind === 'markdown-report') {
      await fs.copy(sourcePath, destinationPath, {
        overwrite: false,
        errorOnExist: true,
        filter: async (current) =>
          !['.git', 'node_modules', '.studio-latex', '.studio-report'].includes(path.basename(current)) &&
          !(await fs.lstat(current)).isSymbolicLink()
      })
      return this.addProjectFromFolder(destinationPath, source.trusted ?? false)
    }

    const newId = uuidv4()
    const settings = this.data.settings.server
    const basePort = activePort || source.preferredPort || settings.defaultPort
    const occupiedPorts = new Set<number>([
      settings.defaultPort,
      ...(activePort ? [activePort] : []),
      ...this.data.projects.flatMap((project) => (project.preferredPort ? [project.preferredPort] : []))
    ])

    let clonePort: number | undefined
    for (let offset = 1; offset < 64512; offset += 1) {
      const candidate = 1024 + ((basePort - 1024 + offset) % 64512)
      if (occupiedPorts.has(candidate)) continue
      try {
        clonePort = await portAllocator.acquire(candidate, 0, true, newId)
        break
      } catch {
        // Try the next port; the allocator also accounts for running projects and other clones.
      }
    }
    if (!clonePort) throw new Error('Không tìm được cổng trống riêng cho bản sao.')

    const stagingPath = path.join(parentPath, `.${path.basename(destinationPath)}-${newId}.tmp`)
    let destinationCreated = false
    try {
      await fs.copy(sourcePath, stagingPath, {
        overwrite: false,
        errorOnExist: true,
        dereference: false,
        filter: async (currentPath) => {
          const relative = path.relative(sourcePath, currentPath)
          if (!relative) return true
          const segments = relative.split(path.sep)
          if (segments.includes('node_modules')) return false
          if (segments.includes('.git')) return false
          try {
            if ((await fs.lstat(currentPath)).isSymbolicLink()) return false
          } catch {
            return false
          }
          return true
        }
      })

      const validation = await this.validateSlidevFolder(stagingPath)
      if (!validation.valid) throw new Error(validation.reason || 'Bản sao không còn hợp lệ sau khi sao chép.')
      await fs.rename(stagingPath, destinationPath)
      destinationCreated = true

      const project: ProjectItem = {
        id: newId,
        name: path.basename(destinationPath),
        path: destinationPath,
        entryFiles: validation.entryFiles,
        gitUrl: null,
        lastOpenedAt: new Date().toISOString(),
        preferredPort: clonePort,
        trusted: source.trusted ?? false
      }
      this.data.projects.unshift(project)
      this.save()
      return project
    } catch (error) {
      await fs.remove(stagingPath).catch(() => undefined)
      if (destinationCreated) await fs.remove(destinationPath).catch(() => undefined)
      throw error
    } finally {
      portAllocator.release(clonePort, newId)
    }
  }
}
