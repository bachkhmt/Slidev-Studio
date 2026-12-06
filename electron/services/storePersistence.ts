import { DEFAULT_SETTINGS, type DeepPartial, type AppSettings } from '../../shared/settings'
import { canonicalPath, samePath } from '../utils/path'
import { deepMerge, sanitizeSettings } from './settingsSanitizer'
import fs from 'fs-extra'
import path from 'path'
import type { StoreData, ProjectItem } from './projectStore'
export interface SecretStorage {
  isEncryptionAvailable(): boolean
  encryptString(value: string): Buffer
  decryptString(value: Buffer): string
}
export function serializeStore(data: StoreData, storage?: SecretStorage): string {
  const persisted = structuredClone(data)
  const password = persisted.settings?.server?.remotePassword
  if (typeof password === 'string')
    persisted.settings.server.remotePassword = !password
      ? ''
      : password.startsWith('encrypted:')
        ? password
        : storage?.isEncryptionAvailable()
          ? `encrypted:${storage.encryptString(password).toString('base64')}`
          : ''
  return JSON.stringify(persisted, null, 2)
}
export function scrubSecretBackups(directory: string, storage: SecretStorage): void {
  for (const name of fs.readdirSync(directory).filter((name) => name.startsWith('projects.json.bak'))) {
    const file = path.join(directory, name)
    try {
      fs.writeFileSync(file, serializeStore(fs.readJsonSync(file), storage), { mode: 0o600 })
      fs.chmodSync(file, 0o600)
    } catch {
      /* Preserve malformed backup for manual recovery. */
    }
  }
}

function migrateV1Settings(old: { themeMode?: unknown; editorFontSize?: unknown; defaultWorkspaceDir?: unknown; nodePathOverride?: unknown }): DeepPartial<AppSettings> {
  const themeMode = old.themeMode
  return {
    appearance: {
      themeId: themeMode === 'light' ? 'academic-overleaf' : 'studio-dark',
      followSystem: themeMode === 'system'
    },
    editor: { fontSize: typeof old.editorFontSize === 'number' ? old.editorFontSize : undefined },
    projects: {
      defaultWorkspaceDir: typeof old.defaultWorkspaceDir === 'string' ? old.defaultWorkspaceDir : undefined
    },
    system: { nodePathOverride: typeof old.nodePathOverride === 'string' ? old.nodePathOverride : '' }
  }
}

export function loadStore(
  configDir: string,
  configPath: string,
  defaults: StoreData,
  warnings: string[]
): { data: StoreData; shouldSave: boolean } {
  let data = defaults,
    shouldSave = false
  try {
    if (!fs.existsSync(configDir)) {
      fs.mkdirpSync(configDir)
    }
    if (fs.existsSync(configPath)) {
      let parsed: StoreData
      try {
        parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'))
      } catch {
        fs.renameSync(configPath, `${configPath}.corrupt-${Date.now()}`)
        warnings.push('Cấu hình bị hỏng đã được giữ lại; Studio đang khôi phục bản sao lưu.')
        try {
          parsed = fs.readJsonSync(`${configPath}.bak`)
        } catch {
          shouldSave = true
          return { data, shouldSave }
        }
      }
      const settings = parsed.settings || {}
      const upgradeLegacyStartupTimeout = settings.settingsVersion === 2 && settings.server?.startupTimeoutMs === 20000
      const currentSettings = upgradeLegacyStartupTimeout
        ? { ...settings, server: { ...settings.server, startupTimeoutMs: DEFAULT_SETTINGS.server.startupTimeoutMs } }
        : settings
      const migrated = settings.settingsVersion === 2 ? currentSettings : migrateV1Settings(settings as unknown as Parameters<typeof migrateV1Settings>[0])
      if (settings.settingsVersion !== 2) {
        const backupPath = `${configPath}.bak-v1`
        if (!fs.existsSync(backupPath) && fs.existsSync(configPath)) fs.copyFileSync(configPath, backupPath)
      }
      const projects = Array.isArray(parsed.projects)
        ? (parsed.projects as ProjectItem[])
            .filter((project) => project && typeof project.path === 'string' && typeof project.id === 'string')
            .map((project) => ({
              ...project,
              path: canonicalPath(project.path),
              entryFiles: Array.isArray(project.entryFiles) ? project.entryFiles : ['slides.md'],
              trusted: typeof project.trusted === 'boolean' ? project.trusted : true
            }))
        : []
      const uniqueProjects: ProjectItem[] = []
      for (const project of [...projects].sort(
        (a, b) => (Date.parse(b.lastOpenedAt) || 0) - (Date.parse(a.lastOpenedAt) || 0)
      )) {
        const existing = uniqueProjects.find((item) => samePath(item.path, project.path))
        if (!existing) uniqueProjects.push(project)
        else if (existing.preferredPort === undefined && project.preferredPort !== undefined)
          existing.preferredPort = project.preferredPort
      }
      data = {
        projects: uniqueProjects,
        settings: sanitizeSettings(deepMerge(data.settings, migrated), data.settings)
      }
      if (settings.settingsVersion !== 2 || uniqueProjects.length !== projects.length || upgradeLegacyStartupTimeout)
        shouldSave = true
    } else {
      shouldSave = true
    }
  } catch (err) {
    console.error('Failed to initialize project store:', err)
  }
  return { data, shouldSave }
}
