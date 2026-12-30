import { serializeStore, scrubSecretBackups, loadStore } from './storePersistence'
import { deepMerge, sanitizeSettings } from './settingsSanitizer'
import { ProjectRegistry } from './projectRegistry'
import { ProjectCloner } from './projectCloner'
import fs from 'fs-extra'
import path from 'path'
import os from 'os'
import { DEFAULT_SETTINGS, type AppSettings, type DeepPartial, type SettingsGroup } from '../../shared/settings'
import { validateSettingsImportFields } from '../utils/settingsImportValidation'
import { dataDir } from '../utils/dataDir'
import type { ReportRenderer } from '../../shared/reports'

export interface ProjectItem {
  kind?: 'slidev' | 'latex' | 'markdown-report'
  reportRenderer?: ReportRenderer
  id: string
  name: string
  path: string
  entryFiles: string[]
  gitUrl: string | null
  lastOpenedAt: string
  preferredPort?: number
  trusted?: boolean
  missing?: boolean
}

export interface SettingsImportPreview {
  settings: AppSettings
  warnings: string[]
  changedSensitive: boolean
}

export type { AppSettings } from '../../shared/settings'

export interface StoreData {
  projects: ProjectItem[]
  settings: AppSettings
}

export class ProjectStore {
  private registryInstance?: ProjectRegistry
  private get registry(): ProjectRegistry {
    return (this.registryInstance ||= new ProjectRegistry(
      () => this.data,
      () => this.save()
    ))
  }
  private clonerInstance?: ProjectCloner
  private get cloner(): ProjectCloner {
    return (this.clonerInstance ||= new ProjectCloner(
      () => this.data,
      () => this.save(),
      this
    ))
  }
  private configDir: string
  private configPath: string
  private secretStorage?: {
    isEncryptionAvailable(): boolean
    encryptString(value: string): Buffer
    decryptString(value: Buffer): string
  }
  private data: StoreData
  public readonly recoveryWarnings: string[] = []
  private settingsSaveTimer: NodeJS.Timeout | null = null

  constructor(configDir = process.env.SLIDEV_STUDIO_CONFIG_DIR || dataDir()) {
    this.configDir = configDir
    this.configPath = path.join(this.configDir, 'projects.json')
    this.data = {
      projects: [],
      settings: {
        ...structuredClone(DEFAULT_SETTINGS),
        projects: {
          ...structuredClone(DEFAULT_SETTINGS.projects),
          defaultWorkspaceDir: path.join(os.homedir(), 'SlidevProjects')
        }
      }
    }
    this.init()
  }

  private init(): void {
    const loaded = loadStore(this.configDir, this.configPath, this.data, this.recoveryWarnings)
    this.data = loaded.data
    if (loaded.shouldSave) this.save()
  }

  private save(): void {
    try {
      const temporary = `${this.configPath}.tmp-${process.pid}`
      if (fs.existsSync(this.configPath)) {
        try {
          // Only a validated previous state may become the recovery copy.
          const previous = JSON.parse(fs.readFileSync(this.configPath, 'utf8'))
          const bakTmp = `${this.configPath}.bak.tmp-${process.pid}`
          fs.writeFileSync(bakTmp, serializeStore(previous, this.secretStorage), { mode: 0o600 })
          fs.renameSync(bakTmp, `${this.configPath}.bak`)
        } catch {
          // Existing file on disk is corrupt/truncated; skip updating .bak and still save valid in-memory state.
        }
      }
      const fd = fs.openSync(temporary, 'w', 0o600)
      try {
        fs.writeFileSync(fd, serializeStore(this.data, this.secretStorage), 'utf8')
        fs.fsyncSync(fd)
      } finally {
        fs.closeSync(fd)
      }
      fs.renameSync(temporary, this.configPath)
    } catch (err) {
      console.error('Failed to save project store:', err)
    }
  }

  public enableSecretStorage(storage: NonNullable<ProjectStore['secretStorage']>): void {
    this.secretStorage = storage
    const value = this.data.settings.server.remotePassword
    if (value.startsWith('encrypted:')) {
      try {
        this.data.settings.server.remotePassword = storage.decryptString(Buffer.from(value.slice(10), 'base64'))
      } catch {
        this.data.settings.server.remotePassword = ''
        this.recoveryWarnings.push('Không thể giải mã mật khẩu remote; vui lòng nhập lại.')
      }
    }
    if (value && !storage.isEncryptionAvailable())
      this.recoveryWarnings.push(
        'Máy này chưa hỗ trợ mã hoá mật khẩu remote; mật khẩu chỉ được giữ trong phiên hiện tại.'
      )
    scrubSecretBackups(this.configDir, storage)
    this.flushSync()
  }

  public flushSync(): void {
    if (this.settingsSaveTimer) clearTimeout(this.settingsSaveTimer)
    this.settingsSaveTimer = null
    this.save()
  }

  private deepMerge<T extends Record<string, any>>(base: T, patch: Record<string, any>): T {
    return deepMerge(base, patch)
  }
  private sanitizeSettings(value: AppSettings): AppSettings {
    return sanitizeSettings(value, this.data.settings)
  }

  private scheduleSettingsSave(): void {
    if (this.settingsSaveTimer) clearTimeout(this.settingsSaveTimer)
    this.settingsSaveTimer = setTimeout(() => {
      this.settingsSaveTimer = null
      this.save()
    }, 300)
  }

  public getSettings(): AppSettings {
    return this.data.settings
  }

  public updateSettings(partial: DeepPartial<AppSettings>): AppSettings {
    this.data.settings = this.sanitizeSettings(this.deepMerge(this.data.settings, partial as Record<string, any>))
    this.scheduleSettingsSave()
    return this.data.settings
  }

  public resetSettings(group?: SettingsGroup): AppSettings {
    if (group) {
      const value = DEFAULT_SETTINGS[group] as any
      this.data.settings = this.sanitizeSettings({
        ...this.data.settings,
        [group]:
          group === 'projects'
            ? { ...structuredClone(value), defaultWorkspaceDir: path.join(os.homedir(), 'SlidevProjects') }
            : structuredClone(value)
      })
    } else {
      this.data.settings = this.sanitizeSettings({
        ...structuredClone(DEFAULT_SETTINGS),
        projects: {
          ...structuredClone(DEFAULT_SETTINGS.projects),
          defaultWorkspaceDir: path.join(os.homedir(), 'SlidevProjects')
        }
      })
    }
    this.scheduleSettingsSave()
    return this.data.settings
  }

  public prepareSettingsImport(input: unknown): SettingsImportPreview {
    const { settings: imported, warnings } = validateSettingsImportFields(input)
    // Exported settings intentionally redact remotePassword to ""; do not wipe an existing saved password on re-import.
    if (imported?.server && imported.server.remotePassword === '' && this.data.settings.server.remotePassword) {
      delete imported.server.remotePassword
    }
    const next = this.sanitizeSettings(this.deepMerge(this.data.settings, imported))
    const current = this.data.settings
    const changedSensitive =
      current.system.nodePathOverride !== next.system.nodePathOverride ||
      current.server.registry !== next.server.registry ||
      current.server.extraArgs !== next.server.extraArgs ||
      (current.server.bindMode !== 'lan' && next.server.bindMode === 'lan') ||
      (!current.server.autoInstallDeps && next.server.autoInstallDeps) ||
      current.server.remotePassword !== next.server.remotePassword ||
      current.export.outputDir !== next.export.outputDir ||
      (!current.mcp.enabled && next.mcp.enabled) ||
      (!current.mcp.allowWrite && next.mcp.allowWrite)
    return { settings: next, warnings, changedSensitive }
  }

  public applySettingsImport(preview: SettingsImportPreview): AppSettings {
    this.data.settings = preview.settings
    this.scheduleSettingsSave()
    return this.data.settings
  }

  public importSettings(input: unknown): AppSettings {
    return this.applySettingsImport(this.prepareSettingsImport(input))
  }

  public getConfigDir(): string {
    return this.configDir
  }

  public getProjects(): ProjectItem[] {
    return this.registry.getProjects()
  }
  public getProject(id: string): ProjectItem | undefined {
    return this.registry.getProject(id)
  }
  public updateProject(id: string, partial: Partial<ProjectItem>): ProjectItem | undefined {
    return this.registry.updateProject(id, partial)
  }
  public removeProject(id: string): boolean {
    return this.registry.removeProject(id)
  }
  public validateSlidevFolder(folder: string) {
    return this.registry.validateSlidevFolder(folder)
  }
  public addProjectFromFolder(folder: string, trusted = false): Promise<ProjectItem> {
    return this.registry.addProjectFromFolder(folder, trusted)
  }
  public relocateProject(id: string, folder: string): Promise<ProjectItem> {
    return this.registry.relocateProject(id, folder)
  }
  public cloneFromGit(url: string, target: string): Promise<ProjectItem> {
    return this.cloner.cloneFromGit(url, target)
  }
  public cloneProject(id: string, target: string, port?: number): Promise<ProjectItem> {
    return this.cloner.cloneProject(id, target, port)
  }
}

export const projectStore = new ProjectStore()
