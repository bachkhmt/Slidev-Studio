import type { ElectronAPI, ProjectItem, AppSettings, FileNode, TemplateInfo, ProcessStatus } from './env'
import { DEFAULT_SETTINGS } from '../shared/settings'

// Safe fallback for window.api
const api: ElectronAPI = (window as any).api || {
  mcp: {
    status: async () => ({
      enabled: false,
      running: false,
      failed: false,
      port: DEFAULT_SETTINGS.mcp.port,
      allowWrite: false,
      callCount: 0,
      connectedClients: []
    }),
    rotateToken: async () => ({
      enabled: false,
      running: false,
      failed: false,
      port: DEFAULT_SETTINGS.mcp.port,
      allowWrite: false,
      callCount: 0,
      connectedClients: []
    }),
    config: async () => ({
      serverName: 'slidev-studio',
      nodeExecutable: 'node',
      shimPath: '',
      configDir: '',
      env: {},
      codexSnippet: '',
      providers: []
    }),
    copyCodexConfig: async () => false,
    copyProviderConfig: async () => false,
    installProvider: async () => {
      throw new Error('API not available')
    },
    onChange: () => () => {}
  },
  documents: {
    state: () => {},
    draftResult: () => {},
    onGetDraft: () => () => {},
    onExternalWrite: () => () => {}
  },
  reports: {
    compiler: async () => ({ available: false }),
    installCompiler: async () => { throw new Error('API not available') },
    status: async (id: string) => ({ projectId: id, state: 'idle', logs: [] }),
    compile: async () => { throw new Error('API not available') },
    latexPreview: async () => ({ pdf: null, points: [] }),
    cancel: async () => {}, readPdf: async () => null, exportPdf: async () => null,
    onChange: () => () => {}
  },
  lifecycle: { onPrepareClose: () => () => {}, prepared: () => {}, confirmUnsaved: async () => 'cancel' },
  collab: {
    inspect: async () => null,
    account: async () => null,
    logout: async () => {},
    openPr: async () => {},
    selectSection: async () => {
      throw new Error('API not available')
    },
    saveDraft: async () => {
      throw new Error('API not available')
    },
    sync: async () => {
      throw new Error('API not available')
    },
    submit: async () => {
      throw new Error('API not available')
    },
    previewEntry: async () => {
      throw new Error('API not available')
    },
    resolveConflict: async () => {
      throw new Error('API not available')
    },
    finishMerge: async () => {
      throw new Error('API not available')
    },
    abortMerge: async () => {
      throw new Error('API not available')
    },
    exportMain: async () => {
      throw new Error('API not available')
    },
    beginLogin: async () => {
      throw new Error('API not available')
    },
    pollLogin: async () => {
      throw new Error('API not available')
    }
  },
  projects: {
    unregister: async () => false,
    relocate: async () => null,
    list: async () => [],
    addFolder: async () => {
      throw new Error('API not available')
    },
    importZip: async () => {
      throw new Error('API not available')
    },
    remove: async () => false,
    cloneFromGit: async () => {
      throw new Error('API not available')
    },
    cloneProject: async () => {
      throw new Error('API not available')
    },
    updateProject: async () => undefined,
    getSettings: async () => DEFAULT_SETTINGS,
    updateSettings: async () => DEFAULT_SETTINGS,
    selectDirectory: async () => null
  },
  process: {
    setActiveProject: async () => {},
    onTrustCancelled: () => () => {},
    release: async () => {},
    prioritize: async () => {},
    start: async () => ({
      port: DEFAULT_SETTINGS.server.defaultPort,
      url: `http://localhost:${DEFAULT_SETTINGS.server.defaultPort}`
    }),
    stop: async () => true,
    restart: async () => ({
      port: DEFAULT_SETTINGS.server.defaultPort,
      url: `http://localhost:${DEFAULT_SETTINGS.server.defaultPort}`
    }),
    recompile: async () => ({
      port: DEFAULT_SETTINGS.server.defaultPort,
      url: `http://localhost:${DEFAULT_SETTINGS.server.defaultPort}`
    }),
    getStatus: async () => null,
    getLogs: async () => [],
    onStatusChange: () => () => {},
    onLog: () => () => {},
    onLogBatch: () => () => {},
    onCompileError: () => () => {},
    onCompileOk: () => () => {},
    onNeedsTrust: () => () => {},
    confirmTrust: async () => false
  },
  fs: {
    listDir: async () => [],
    watch: async () => {},
    unwatch: async () => {},
    create: async () => {},
    rename: async () => {},
    trash: async () => {},
    onChanged: () => () => {},
    watchDocuments: async () => {},
    onDocumentsChanged: () => () => {},
    readFileSafe: async () => ({ kind: 'text' as const, size: 0, content: '' }),
    listDirectory: async () => [],
    statFile: async () => ({ mtimeMs: 0, size: 0 }),
    readFile: async () => '',
    writeFile: async () => ({ mtimeMs: 0, size: 0 }),
    listTree: async () => [],
    showInFolder: async () => {}
  },
  scaffold: {
    cancel: async () => false,
    listTemplates: async () => [],
    create: async () => {
      throw new Error('API not available')
    },
    onLog: () => () => {}
  },
  export: {
    cancel: async () => false,
    run: async () => ({ success: true, outputPath: '' }),
    runBatch: async () => [],
    checkDeps: async () => ({ ok: true }),
    installDeps: async () => ({ success: true }),
    onBatchProgress: () => () => {},
    onLog: () => () => {}
  },
  env: {
    checkNode: async () => ({ ok: true, version: 'v22.0.0' }),
    checkGit: async () => ({ ok: true, version: 'git' })
  },
  settings: {
    get: async () => DEFAULT_SETTINGS,
    update: async () => DEFAULT_SETTINGS,
    reset: async () => DEFAULT_SETTINGS,
    export: async () => null,
    import: async () => null,
    onImportWarnings: () => () => {},
    openConfigDir: async () => '',
    onChange: () => () => {},
    onSystemTheme: () => () => {}
  },
  preview: { registerGuest: async () => {}, getPreloadPath: async () => '' },
  system: { setZoom: () => {} },
  window: {
    isMac: false,
    isFullscreen: async () => false,
    onFullscreenChange: () => () => {}
  }
}

export default api
export type { ProjectItem, AppSettings, FileNode, TemplateInfo, ProcessStatus }
export type ProcessStatusType = ProcessStatus['status']
