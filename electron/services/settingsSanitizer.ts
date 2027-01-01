import { DEFAULT_SETTINGS, type AppSettings } from '../../shared/settings'
import { THEME_IDS } from '../../shared/themeIds'

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const OPTIONAL_DEFAULT_OPTION_KEYS = new Set(['range', 'timeout', 'outputName'])
const LIGHT_THEME_IDS = ['academic-overleaf', 'github-light'] as const
const DARK_THEME_IDS = ['studio-dark', 'dracula', 'nord', 'catppuccin-mocha'] as const

export function deepMerge<T extends Record<string, any>>(
  base: T,
  patch: Record<string, any>,
  parentKey?: string
): T {
  const result: Record<string, any> = structuredClone(base)
  for (const [key, value] of Object.entries(patch || {})) {
    if (FORBIDDEN_KEYS.has(key)) continue
    if (value === undefined) continue
    const hasOwnBase = Object.prototype.hasOwnProperty.call(base, key)
    const isAllowedOptional = parentKey === 'defaultOptions' && OPTIONAL_DEFAULT_OPTION_KEYS.has(key)
    // Allow explicit `null` to clear optional scalar fields (e.g. export.defaultOptions.range/timeout).
    if (value === null) {
      if (hasOwnBase || isAllowedOptional) result[key] = undefined
      continue
    }
    if (!hasOwnBase && !isAllowedOptional) continue
    const baseValue = base[key]
    if (baseValue && typeof baseValue === 'object' && !Array.isArray(baseValue)) {
      if (typeof value === 'object' && !Array.isArray(value)) result[key] = deepMerge(baseValue, value, key)
      continue
    }
    if (Array.isArray(baseValue) && !Array.isArray(value)) continue
    result[key] = structuredClone(value)
  }
  return result as T
}

export function sanitizeSettings(value: AppSettings, defaults: AppSettings): AppSettings {
  const safeNumber = (input: unknown, fallback: number, min: number, max: number): number => {
    const number = Number(input)
    return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback
  }
  const pick = <T extends string>(input: unknown, allowed: readonly T[], fallback: T): T =>
    allowed.includes(input as T) ? (input as T) : fallback
  const safeString = (input: unknown, fallback: string): string => (typeof input === 'string' ? input : fallback)
  const safeBoolean = (input: unknown, fallback: boolean): boolean => (typeof input === 'boolean' ? input : fallback)
  const themeIds = THEME_IDS
  const settings = deepMerge(structuredClone(DEFAULT_SETTINGS), value as unknown as Record<string, any>)
  // Only run v1 legacy top-level migrations on pre-v2 payloads so v2 imports cannot bypass field validation.
  if ((value as any)?.settingsVersion !== 2) {
    const legacyWorkspace = (value as any)?.defaultWorkspaceDir
    const legacyNodePath = (value as any)?.nodePathOverride
    const legacyFontSize = (value as any)?.editorFontSize
    if (typeof legacyWorkspace === 'string' && legacyWorkspace && !settings.projects.defaultWorkspaceDir)
      settings.projects.defaultWorkspaceDir = legacyWorkspace
    if (typeof legacyNodePath === 'string' && legacyNodePath && !settings.system.nodePathOverride)
      settings.system.nodePathOverride = legacyNodePath
    if (legacyFontSize !== undefined) settings.editor.fontSize = legacyFontSize
  }
  settings.settingsVersion = 2
  settings.appearance.themeId = pick(settings.appearance.themeId, themeIds, defaults.appearance.themeId)
  settings.appearance.themeIdLight = pick(settings.appearance.themeIdLight, LIGHT_THEME_IDS, 'academic-overleaf')
  settings.appearance.themeIdDark = pick(settings.appearance.themeIdDark, DARK_THEME_IDS, 'studio-dark')
  settings.appearance.uiZoom = safeNumber(settings.appearance.uiZoom, 1, 0.85, 1.25)
  settings.appearance.uiFontFamily = pick(
    settings.appearance.uiFontFamily,
    ['system', 'inter', 'source-sans'] as const,
    'system'
  )
  settings.appearance.followSystem = safeBoolean(settings.appearance.followSystem, false)
  settings.editor.fontSize = safeNumber(settings.editor.fontSize, 14, 10, 32)
  settings.editor.fontFamily = safeString(settings.editor.fontFamily, DEFAULT_SETTINGS.editor.fontFamily)
  settings.editor.fontLigatures = safeBoolean(settings.editor.fontLigatures, false)
  settings.editor.lineNumbers = safeBoolean(settings.editor.lineNumbers, true)
  settings.editor.minimap = safeBoolean(settings.editor.minimap, true)
  settings.editor.autoSaveDelayMs = safeNumber(settings.editor.autoSaveDelayMs, 1200, 100, 10000)
  settings.editor.autoSaveGuard = safeBoolean(settings.editor.autoSaveGuard, true)
  settings.editor.monacoTheme = safeString(settings.editor.monacoTheme, 'follow-app')
  settings.editor.tabSize = Number(settings.editor.tabSize) === 4 ? 4 : 2
  settings.editor.wordWrap = pick(settings.editor.wordWrap, ['on', 'off'] as const, 'on')
  settings.editor.renderWhitespace = pick(
    settings.editor.renderWhitespace,
    ['none', 'selection', 'all'] as const,
    'selection'
  )
  settings.editor.autoSave = pick(settings.editor.autoSave, ['off', 'afterDelay', 'onBlur'] as const, 'afterDelay')
  settings.preview.navMode = pick(
    settings.preview.navMode,
    ['paged', 'scroll-vertical', 'scroll-horizontal'] as const,
    'paged'
  )
  settings.preview.wheelAxis = pick(settings.preview.wheelAxis, ['horizontal', 'vertical', 'both'] as const, 'both')
  settings.preview.fitMode = pick(settings.preview.fitMode, ['fit-width', 'fit-height', 'manual'] as const, 'fit-width')
  settings.preview.colorScheme = pick(
    settings.preview.colorScheme,
    ['follow-app', 'light', 'dark', 'slide-default'] as const,
    'follow-app'
  )
  settings.preview.slideGapPx = safeNumber(settings.preview.slideGapPx, 24, 0, 120)
  settings.preview.scrollSnap = safeBoolean(settings.preview.scrollSnap, true)
  settings.preview.restoreSlideAfterRestart = safeBoolean(settings.preview.restoreSlideAfterRestart, true)
  settings.preview.sourceJump.enabled = safeBoolean(settings.preview.sourceJump.enabled, true)
  settings.preview.sourceJump.trigger = pick(
    settings.preview.sourceJump.trigger,
    ['alt-click', 'ctrl-click', 'double-click', 'click'] as const,
    'alt-click'
  )
  settings.preview.sourceJump.flashMs = safeNumber(settings.preview.sourceJump.flashMs, 1000, 100, 5000)
  settings.preview.sourceJump.syncEditorToPreview = safeBoolean(settings.preview.sourceJump.syncEditorToPreview, false)
  settings.server.maxConcurrentServers = Math.round(safeNumber(settings.server.maxConcurrentServers, 3, 1, 10))
  settings.server.idleStopMinutes = safeNumber(settings.server.idleStopMinutes, 0, 0, 120)
  settings.server.defaultPort = safeNumber(
    settings.server.defaultPort,
    DEFAULT_SETTINGS.server.defaultPort,
    1024,
    65535
  )
  settings.server.portScanRange = safeNumber(
    settings.server.portScanRange,
    DEFAULT_SETTINGS.server.portScanRange,
    0,
    10000
  )
  settings.server.startupTimeoutMs = safeNumber(
    settings.server.startupTimeoutMs,
    DEFAULT_SETTINGS.server.startupTimeoutMs,
    1000,
    120000
  )
  settings.server.bindMode = pick(settings.server.bindMode, ['localhost', 'lan'] as const, 'localhost')
  settings.server.packageManager = pick(settings.server.packageManager, ['npm', 'pnpm', 'yarn', 'bun'] as const, 'npm')
  settings.server.strictPort = safeBoolean(settings.server.strictPort, false)
  settings.server.remotePassword = safeString(settings.server.remotePassword, '')
  settings.server.openExternalBrowser = safeBoolean(settings.server.openExternalBrowser, false)
  settings.server.extraArgs = safeString(settings.server.extraArgs, '')
  settings.server.autoInstallDeps = safeBoolean(settings.server.autoInstallDeps, true)
  settings.server.registry = safeString(settings.server.registry, '')
  settings.server.stopServerOnTabClose = safeBoolean(settings.server.stopServerOnTabClose, true)
  settings.server.keepServersOnQuit = safeBoolean(settings.server.keepServersOnQuit, false)
  settings.export.defaultFormat = pick(
    settings.export.defaultFormat,
    ['pdf', 'png', 'pptx', 'pptx-editable', 'md', 'build'] as const,
    'pdf'
  )
  settings.export.outputDir = safeString(settings.export.outputDir, 'project/export')
  settings.export.openFolderAfterExport = safeBoolean(settings.export.openFolderAfterExport, false)
  const rawDefaultOptions =
    (value as any)?.export?.defaultOptions && typeof (value as any).export.defaultOptions === 'object'
      ? (value as any).export.defaultOptions
      : settings.export.defaultOptions
  const exportOptions =
    rawDefaultOptions && typeof rawDefaultOptions === 'object'
      ? rawDefaultOptions
      : DEFAULT_SETTINGS.export.defaultOptions
  settings.export.defaultOptions = {
    range: typeof exportOptions.range === 'string' && exportOptions.range.trim() ? exportOptions.range : undefined,
    dark: safeBoolean(exportOptions.dark, false),
    withClicks: safeBoolean(exportOptions.withClicks, false),
    omitBackground: safeBoolean(exportOptions.omitBackground, false),
    timeout:
      exportOptions.timeout === undefined || exportOptions.timeout === null
        ? undefined
        : safeNumber(exportOptions.timeout, 30000, 1000, 120000),
    outputName: typeof exportOptions.outputName === 'string' && exportOptions.outputName.trim() ? exportOptions.outputName : undefined
  }
  settings.projects.defaultWorkspaceDir = safeString(
    settings.projects.defaultWorkspaceDir,
    defaults.projects.defaultWorkspaceDir
  )
  settings.projects.defaultAuthor = safeString(settings.projects.defaultAuthor, '')
  settings.projects.defaultCliRange = safeString(settings.projects.defaultCliRange, '^53.0.0')
  settings.projects.gitInitOnCreate = safeBoolean(settings.projects.gitInitOnCreate, false)
  settings.projects.restoreTabsOnLaunch = safeBoolean(settings.projects.restoreTabsOnLaunch, false)
  settings.projects.confirmBeforeCloseTab = safeBoolean(settings.projects.confirmBeforeCloseTab, true)
  settings.system.nodePathOverride = safeString(settings.system.nodePathOverride, '')
  settings.system.logLevel = pick(settings.system.logLevel, ['error', 'info', 'debug'] as const, 'info')
  settings.mcp.enabled = safeBoolean(settings.mcp.enabled, false)
  settings.mcp.allowWrite = safeBoolean(settings.mcp.allowWrite, false)
  settings.mcp.port = Math.trunc(safeNumber(settings.mcp.port, DEFAULT_SETTINGS.mcp.port, 1024, 65535))
  return settings
}
