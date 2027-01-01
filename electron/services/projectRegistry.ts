import fs from 'fs-extra'
import path from 'path'
import { v4 as uuidv4 } from 'uuid'
import { canonicalPath, samePath } from '../utils/path'
import { readPrefix } from '../utils/readPrefix'
import type { ProjectItem, StoreData } from './projectStore'
import { BK_STYLE2_MARKDOWN } from '../../shared/reports'
export class ProjectRegistry {
  constructor(
    private readData: () => StoreData,
    private save: () => void
  ) {}
  private get data(): StoreData {
    return this.readData()
  }
  public getProjects(): ProjectItem[] {
    // Filter out missing folders or keep them with flag
    return [...this.data.projects].sort((a, b) => {
      const timeA = new Date(a.lastOpenedAt).getTime() || 0
      const timeB = new Date(b.lastOpenedAt).getTime() || 0
      return timeB - timeA
    })
  }

  public getProject(id: string): ProjectItem | undefined {
    return this.data.projects.find((p) => p.id === id)
  }

  public updateProject(id: string, partial: Partial<ProjectItem>): ProjectItem | undefined {
    const project = this.data.projects.find((p) => p.id === id)
    if (!project) return undefined
    if (typeof partial.name === 'string' && partial.name.trim().length >= 1 && partial.name.trim().length <= 100)
      project.name = partial.name.trim()
    if (
      'preferredPort' in partial &&
      (partial.preferredPort === undefined ||
        (Number.isInteger(partial.preferredPort) && partial.preferredPort >= 1024 && partial.preferredPort <= 65535))
    ) {
      project.preferredPort = partial.preferredPort
    }
    if (typeof partial.trusted === 'boolean') project.trusted = partial.trusted
    if (
      Array.isArray(partial.entryFiles) &&
      partial.entryFiles.every(
        (file) =>
          typeof file === 'string' &&
          file.endsWith(project.kind === 'latex' ? '.tex' : '.md') &&
          !/[\\/]|\.\./.test(file) &&
          !file.startsWith('-')
      )
    ) {
      project.entryFiles = [...partial.entryFiles]
    }
    this.save()
    return project
  }

  public removeProject(id: string): boolean {
    const initialLen = this.data.projects.length
    this.data.projects = this.data.projects.filter((p) => p.id !== id)
    if (this.data.projects.length !== initialLen) {
      this.save()
      return true
    }
    return false
  }

  public async relocateProject(id: string, folder: string): Promise<ProjectItem> {
    const project = this.getProject(id)
    if (!project) throw new Error('Không tìm thấy dự án')
    const validation = await this.validateSlidevFolder(folder)
    if (!validation.valid) throw new Error(validation.reason)
    if (this.data.projects.some((other) => other.id !== id && samePath(other.path, folder)))
      throw new Error('Thư mục này đã thuộc dự án khác')
    project.path = canonicalPath(folder)
    project.entryFiles = validation.entryFiles
    project.kind = validation.kind || 'slidev'
    project.reportRenderer = validation.reportRenderer
    project.missing = false
    this.save()
    return project
  }

  public async validateSlidevFolder(
    folderPath: string
  ): Promise<{
    valid: boolean
    entryFiles: string[]
    kind?: ProjectItem['kind']
    reportRenderer?: ProjectItem['reportRenderer']
    reason?: string
  }> {
    if (!fs.existsSync(folderPath)) {
      return { valid: false, entryFiles: [], reason: 'Thư mục không tồn tại' }
    }
    const stat = await fs.stat(folderPath)
    if (!stat.isDirectory()) {
      return { valid: false, entryFiles: [], reason: 'Đường dẫn không phải là thư mục' }
    }

    const files = await fs.readdir(folderPath)
    if (files.includes('studio-report.json')) {
      try {
        const manifest = await fs.readJson(path.join(folderPath, 'studio-report.json'))
        const entryPattern = manifest.kind === 'markdown-report' ? /^[^\\/]+\.md$/i : /^[^\\/]+\.tex$/i
        if (
          manifest.version !== 1 ||
          !['latex', 'markdown-report'].includes(manifest.kind) ||
          typeof manifest.mainFile !== 'string' ||
          !entryPattern.test(manifest.mainFile) ||
          manifest.mainFile.includes('..') ||
          manifest.mainFile.startsWith('-')
        )
          throw new Error('invalid')
        if (!(await fs.stat(path.join(folderPath, manifest.mainFile))).isFile()) throw new Error('missing')
        return {
          valid: true,
          entryFiles: [manifest.mainFile],
          kind: manifest.kind,
          ...(manifest.kind === 'markdown-report' && manifest.templateId === BK_STYLE2_MARKDOWN
            ? { reportRenderer: 'pandoc-latex' }
            : {})
        }
      } catch {
        return { valid: false, entryFiles: [], reason: 'studio-report.json hoặc file LaTeX chính không hợp lệ.' }
      }
    }
    let hasSlidevDep = false

    // Check package.json
    if (files.includes('package.json')) {
      try {
        const pkg = await fs.readJson(path.join(folderPath, 'package.json'))
        const allDeps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) }
        if (allDeps['@slidev/cli'] || allDeps['@slidev/client']) {
          hasSlidevDep = true
        }
      } catch {
        // ignore json error
      }
    }

    const candidates = files.filter((file) => /^[^\\/-][^\\/]*\.tex$/.test(file) && !file.includes('..'))
    if (!hasSlidevDep)
      for (const file of candidates.sort((a, b) => Number(b === 'main.tex') - Number(a === 'main.tex'))) {
        try {
          const texPath = path.join(folderPath, file)
          if ((await fs.lstat(texPath)).isFile()) {
            const source = await readPrefix(texPath, 16384)
            if (/\\documentclass(?:\[[^\]]*\])?\s*\{/.test(source))
              return { valid: true, entryFiles: [file], kind: 'latex' }
          }
        } catch {
          // ignore unreadable TeX files and continue Slidev validation
        }
      }

    // Check markdown files
    const mdFiles = files.filter((f) => f.endsWith('.md') && f.toLowerCase() !== 'readme.md')
    const validEntryFiles: string[] = []

    for (const f of mdFiles) {
      try {
        const content = (await readPrefix(path.join(folderPath, f))).replace(/^\uFEFF/, '').trimStart()
        if (
          content.startsWith('---') &&
          (content.includes('theme:') || content.includes('layout:') || content.includes('title:'))
        ) {
          validEntryFiles.push(f)
        }
      } catch {
        // ignore read error
      }
    }

    // Also check README.md if no other md files found
    if (validEntryFiles.length === 0 && files.includes('README.md')) {
      try {
        const content = (await readPrefix(path.join(folderPath, 'README.md'))).replace(/^\uFEFF/, '').trimStart()
        if (content.startsWith('---') && (content.includes('theme:') || content.includes('layout:'))) {
          validEntryFiles.push('README.md')
        }
      } catch {
        // ignore
      }
    }

    // Also include any slides*.md files if hasSlidevDep is true
    if (hasSlidevDep && validEntryFiles.length === 0) {
      for (const f of mdFiles) {
        if (f.startsWith('slides') || f === 'index.md') {
          validEntryFiles.push(f)
        }
      }
      if (validEntryFiles.length === 0 && mdFiles.length > 0) {
        validEntryFiles.push(...mdFiles)
      }
    }

    if (!hasSlidevDep && validEntryFiles.length === 0) {
      return {
        valid: false,
        entryFiles: [],
        reason:
          'Không tìm thấy dự án Slidev hoặc báo cáo. Chọn thư mục chứa tệp .tex có \\documentclass, studio-report.json hoặc tệp Markdown Slidev.'
      }
    }

    // Sort: slides.md first if present
    validEntryFiles.sort((a, b) => {
      if (a === 'slides.md') return -1
      if (b === 'slides.md') return 1
      return a.localeCompare(b)
    })

    if (validEntryFiles.length === 0) {
      validEntryFiles.push('slides.md')
    }

    return { valid: true, entryFiles: validEntryFiles }
  }

  public async addProjectFromFolder(folderPath: string, trusted = false): Promise<ProjectItem> {
    const resolvedPath = canonicalPath(folderPath)
    const validation = await this.validateSlidevFolder(resolvedPath)
    if (!validation.valid) {
      throw new Error(validation.reason || 'Thư mục không hợp lệ')
    }

    // Check if already registered
    const existing = this.data.projects.find((p) => samePath(p.path, resolvedPath))
    if (existing) {
      existing.lastOpenedAt = new Date().toISOString()
      const discovered = new Set(validation.entryFiles)
      const existingEntries = Array.isArray(existing.entryFiles) ? existing.entryFiles : []
      if (validation.kind === 'latex' && existing.kind === 'latex') {
        const preferred = existingEntries[0]
        if (
          preferred &&
          /^[^\\/-][^\\/]*\.tex$/.test(preferred) &&
          !preferred.includes('..') &&
          (await fs.lstat(path.join(resolvedPath, preferred)).catch(() => null))?.isFile()
        )
          discovered.add(preferred)
      }
      const previous = existingEntries.filter((file) => discovered.has(file))
      existing.entryFiles = [...previous, ...validation.entryFiles.filter((file) => !previous.includes(file))]
      existing.kind = validation.kind || 'slidev'
      existing.reportRenderer = validation.reportRenderer
      this.save()
      return existing
    }

    const folderName = path.basename(resolvedPath)
    const newProject: ProjectItem = {
      id: uuidv4(),
      kind: validation.kind || 'slidev',
      reportRenderer: validation.reportRenderer,
      name: folderName,
      path: resolvedPath,
      entryFiles: validation.entryFiles,
      gitUrl: null,
      lastOpenedAt: new Date().toISOString(),
      preferredPort: undefined,
      trusted
    }

    this.data.projects.unshift(newProject)
    this.save()
    return newProject
  }
}
