import { taskRegistry } from './services/taskRegistry'
import { hasSingleInstanceLock } from './singleInstanceLock'
import { app, BrowserWindow, shell, nativeTheme, ipcMain, webContents, safeStorage } from 'electron'
import path from 'path'
import os from 'os'
import fixPath from 'fix-path'
import { diag, configureDiagnostics, flushDiagnostics } from './utils/diag'
import { resolvePreloadPath } from './utils/preloadPath'
import { registerCloseCoordinator } from './services/closeCoordinator'

// Fix PATH for GUI launch on macOS
fixPath()

if (process.platform === 'win32') app.setAppUserModelId('com.slidev.studio')

let mainWindow: BrowserWindow | null = null
let focusOnReady = false
let appInitialized = false
const closeCoordinator = registerCloseCoordinator(async () => {
  try {
    // Stop taking agent calls first, and remove our endpoint.json.
    await mcpController?.stop()
    await taskRegistry.cancelAll()
    projectStore?.flushSync()
    await processManager?.stopAll()
    await reportManager?.stopAll()
    await flushDiagnostics()
  } catch (err) {
    console.error('Error stopping processes before quit:', err)
  }
  app.exit(0)
})
let projectStore: typeof import('./services/projectStore').projectStore | null = null
let processManager: typeof import('./services/processManager').processManager | null = null
let reportManager: typeof import('./services/reportManager').reportManager | null = null
let mcpController: ReturnType<typeof import('./mcp/controller').createMcpController> | undefined
let getSettingsBackgroundColor: typeof import('./services/themeColors').getSettingsBackgroundColor | null = null

function currentLanHost(): string | undefined {
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) if (entry.family === 'IPv4' && !entry.internal) return entry.address
  }
  return undefined
}

function isAllowedPreviewUrl(value: string): boolean {
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' || !url.port || !/^\d+$/.test(url.port)) return false
    if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') return true
    return projectStore?.getSettings().server.bindMode === 'lan' && url.hostname === currentLanHost()
  } catch {
    return false
  }
}

function openExternalHttpUrl(value: string): void {
  try {
    const protocol = new URL(value).protocol
    if (protocol === 'http:' || protocol === 'https:') {
      void shell
        .openExternal(value)
        .catch((error) => diag('open-external-error', { url: value, message: error.message }))
    } else {
      diag('blocked-webview-navigation', { url: value, protocol })
    }
  } catch {
    diag('blocked-webview-navigation', { url: value, protocol: 'invalid' })
  }
}

ipcMain.handle('window:isFullscreen', () => mainWindow?.isFullScreen() ?? false)

const previewOrigins = new Map<number, string>()
ipcMain.handle('preview:registerGuest', (event, input: { webContentsId: number; url: string }) => {
  const guest = webContents.fromId(input.webContentsId)
  if (
    !guest ||
    guest.getType() !== 'webview' ||
    guest.hostWebContents !== event.sender ||
    !isAllowedPreviewUrl(input.url)
  )
    throw new Error('Preview guest không hợp lệ')
  previewOrigins.set(guest.id, new URL(input.url).origin)
})

app.on('web-contents-created', (_event, contents) => {
  contents.on('will-attach-webview', (event, webPreferences, params) => {
    // PreviewPane assigns the initial src after attachment to avoid a duplicate load.
    // Empty src is therefore deferred and will be constrained by will-navigate below.
    if (params.src && params.src !== 'about:blank' && !isAllowedPreviewUrl(params.src)) {
      event.preventDefault()
      return
    }
    const preferences = webPreferences as Record<string, unknown>
    delete preferences.preloadURL
    delete preferences.preload
    // WebPreferences.preload expects a filesystem path. The webview element's
    // preload attribute is a file:// URL, but will-attach-webview receives the
    // normalized BrowserWindow preferences where Chromium expects the path itself.
    // Prefer the CommonJS bundle because webview renderers are sandboxed and
    // Electron cannot load ESM preloads in a sandboxed renderer.
    preferences.preload = resolvePreloadPath('webview')
    preferences.nodeIntegration = false
    preferences.contextIsolation = true
    preferences.webSecurity = true
    preferences.allowRunningInsecureContent = false
  })

  if (contents.getType() !== 'webview') return
  contents.on('preload-error', (_event, preloadPath, error) => {
    diag('webview-preload-error', {
      preloadPath,
      message: error.message,
      stack: error.stack
    })
  })
  contents.once('destroyed', () => previewOrigins.delete(contents.id))
  contents.on('will-navigate', (event, navigationUrl) => {
    let target: URL | undefined
    try {
      target = new URL(navigationUrl)
    } catch {
      /* Block malformed destinations. */
    }
    if (!target) {
      event.preventDefault()
      return
    }
    const registered = previewOrigins.get(contents.id)
    if (registered && target.origin === registered) return
    event.preventDefault()
    openExternalHttpUrl(navigationUrl)
  })
  contents.setWindowOpenHandler(({ url }) => {
    openExternalHttpUrl(url)
    return { action: 'deny' }
  })
})

function appBackgroundColor(): string {
  if (!projectStore || !getSettingsBackgroundColor) throw new Error('Slidev Studio chưa khởi tạo xong')
  return getSettingsBackgroundColor(projectStore.getSettings(), nativeTheme.shouldUseDarkColors)
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    title: 'Slidev Studio',
    icon: app.isPackaged ? path.join(process.resourcesPath, 'icon.png') : path.join(__dirname, '../../build/icon.png'),
    backgroundColor: appBackgroundColor(),
    ...(process.platform === 'darwin'
      ? {
          titleBarStyle: 'hiddenInset' as const,
          trafficLightPosition: { x: 16, y: 14 }
        }
      : {}),
    show: false,
    autoHideMenuBar: false,
    webPreferences: {
      preload: resolvePreloadPath('index'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true // Required for <webview> Live Preview
    }
  })

  const notifyFullscreen = (isFullscreen: boolean) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('window:fullscreen', isFullscreen)
    }
  }
  mainWindow.on('enter-full-screen', () => notifyFullscreen(true))
  mainWindow.on('leave-full-screen', () => notifyFullscreen(false))

  processManager?.registerWindow(mainWindow)
  closeCoordinator.attach(mainWindow)

  mainWindow.on('ready-to-show', () => {
    mainWindow?.show()
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  // Open external links in default browser
  mainWindow.webContents.setWindowOpenHandler((details) => {
    openExternalHttpUrl(details.url)
    return { action: 'deny' }
  })

  // electron-vite dev server url or production index.html
  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
}

app.on('second-instance', () => {
  if (!app.isReady() || !appInitialized) {
    focusOnReady = true
    return
  }
  if (!mainWindow || mainWindow.isDestroyed()) createWindow()
  if (mainWindow?.isMinimized()) mainWindow.restore()
  mainWindow?.show()
  mainWindow?.focus()
})

void app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) return
  const [
    projectsIpc,
    processIpc,
    fsIpc,
    scaffoldIpc,
    exportIpc,
    settingsIpc,
    processService,
    projectService,
    themeColors,
    pidRegistry
  ] = await Promise.all([
    import('./ipc/projects.ipc'),
    import('./ipc/process.ipc'),
    import('./ipc/fs.ipc'),
    import('./ipc/scaffold.ipc'),
    import('./ipc/export.ipc'),
    import('./ipc/settings.ipc'),
    import('./services/processManager'),
    import('./services/projectStore'),
    import('./services/themeColors'),
    import('./services/pidRegistry')
  ])
  processManager = processService.processManager
  projectStore = projectService.projectStore
  projectStore.enableSecretStorage(safeStorage)
  configureDiagnostics(() => projectService.projectStore.getSettings().system.logLevel)
  getSettingsBackgroundColor = themeColors.getSettingsBackgroundColor
  const applyMcp = (settings: ReturnType<typeof projectService.projectStore.getSettings>) => {
    void mcpController?.apply(settings.mcp)
  }
  projectsIpc.registerProjectsIpc(applyMcp)
  processIpc.registerProcessIpc()
  fsIpc.registerFsIpc()
  scaffoldIpc.registerScaffoldIpc()
  exportIpc.registerExportIpc()
  settingsIpc.registerSettingsIpc(applyMcp)
  const collabIpc = await import('./ipc/collab.ipc')
  collabIpc.registerCollabIpc()
  const [{ DraftRegistry }, { collaborationService }, { createMcpController }, { registerMcpIpc }] = await Promise.all([
    import('./mcp/draftRegistry'),
    import('./services/collabRuntime'),
    import('./mcp/controller'),
    import('./ipc/mcp.ipc')
  ])
  const currentContents = () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : undefined)
  const edits: NonNullable<import('./mcp/tools/common').StudioToolServices['edits']> = {
    drafts: new DraftRegistry(currentContents),
    writeFile: (root, file, content, beforeWrite) =>
      collaborationService.writeFile(root, file, content, beforeWrite),
    compileCheckpoints: new Map()
  }
  const configDir = projectStore.getConfigDir()
  const appVersion = app.getVersion()
  mcpController = createMcpController({
    async start(settings, onClientConnected) {
      const [{ startMcpRuntime }, { createStudioServer }] = await Promise.all([
        import('./mcp/runtime'),
        import('./mcp/server')
      ])
      const runtime = await startMcpRuntime({
        settings,
        configDir,
        appVersion,
        onClientConnected,
        createServer: (context) => createStudioServer(context, appVersion, {
          projectStore: projectService.projectStore,
          processManager: processService.processManager,
          userData: app.getPath('userData'),
          edits,
          onCall(tool, projectId, ms, ok) {
            diag('mcp-call', { tool, projectId, ms, ok })
            mcpController?.recordCall()
          }
        })
      })
      if (runtime) diag('mcp-started', { port: runtime.port })
      return runtime
    },
    notify(status) {
      const contents = currentContents()
      if (contents && !contents.isDestroyed()) contents.send('mcp:changed', status)
    },
    onError: (error) => diag('mcp-start-error', { message: (error as Error).message })
  })
  registerMcpIpc(mcpController, configDir, currentContents)
  const reportsIpc = await import('./ipc/reports.ipc')
  reportsIpc.registerReportsIpc()
  reportManager = (await import('./services/reportManager')).reportManager
  applyMcp(projectStore.getSettings())
  await pidRegistry.reapOrphans()
  createWindow()
  appInitialized = true
  if (focusOnReady) {
    mainWindow?.show()
    mainWindow?.focus()
    focusOnReady = false
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

// Clean up all running Slidev dev servers when app quits
app.on('before-quit', (e) => {
  if (!closeCoordinator.allowed) {
    e.preventDefault()
    void closeCoordinator.quit(mainWindow)
  }
})

app.on('window-all-closed', async () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

let signalCleanupStarted = false
const cleanupOnSignal = async (signal: NodeJS.Signals): Promise<void> => {
  if (signalCleanupStarted) return
  signalCleanupStarted = true
  projectStore?.flushSync()
  diag('signal-cleanup', { signal })
  processManager?.killAllSync()
  try {
    await mcpController?.stop()
    await taskRegistry.cancelAll()
    await reportManager?.stopAll()
    await flushDiagnostics()
  } catch (err) {
    console.error('Error cleaning up tasks after signal:', err)
  }
  app.exit(0)
}
process.on('SIGTERM', () => {
  void cleanupOnSignal('SIGTERM')
})
process.on('SIGINT', () => {
  void cleanupOnSignal('SIGINT')
})
process.on('SIGHUP', () => {
  void cleanupOnSignal('SIGHUP')
})
process.on('exit', () => {
  projectStore?.flushSync()
  processManager?.killAllSync()
})
