import { app, clipboard, ipcMain, type WebContents } from 'electron'
import path from 'node:path'
import type { McpProviderId } from '../../shared/mcp'
import { buildMcpClientConfig, findMcpNode, findProviderConfig } from '../mcp/clientConfig'
import type { createMcpController } from '../mcp/controller'
import { installMcpProviderConfig } from '../mcp/providerInstaller'
import { projectStore } from '../services/projectStore'
import { buildEnv } from '../utils/env'

const PROVIDER_IDS = new Set<McpProviderId>([
  'codex',
  'claude-code',
  'claude-desktop',
  'gemini-cli',
  'antigravity',
  'opencode',
  'vscode',
  'cursor'
])

function assertProviderId(value: unknown): McpProviderId {
  if (typeof value !== 'string' || !PROVIDER_IDS.has(value as McpProviderId)) {
    throw new Error('Nhà cung cấp MCP không hợp lệ.')
  }
  return value as McpProviderId
}

export function registerMcpIpc(
  controller: ReturnType<typeof createMcpController>,
  configDir: string,
  currentWindow: () => WebContents | undefined
): void {
  function trusted(event: Electron.IpcMainInvokeEvent) {
    const window = currentWindow()
    if (!window || event.sender !== window || event.senderFrame !== window.mainFrame)
      throw new Error('MCP settings can only be managed from the Studio window.')
  }

  ipcMain.handle('mcp:status', (event) => {
    trusted(event)
    return controller.getStatus()
  })
  ipcMain.handle('mcp:rotateToken', async (event) => {
    trusted(event)
    await controller.rotateToken()
  })
  const clientConfig = async () =>
    buildMcpClientConfig({
      nodeExecutable: await findMcpNode(buildEnv(projectStore.getSettings()).PATH ?? ''),
      shim: app.isPackaged
        ? path.join(process.resourcesPath, 'mcp', 'shim.cjs')
        : path.join(app.getAppPath(), 'scripts', 'mcp-shim.mjs'),
      configDir: path.resolve(configDir),
      platform: process.platform
    })
  ipcMain.handle('mcp:config', (event) => {
    trusted(event)
    return clientConfig()
  })
  ipcMain.handle('mcp:copyCodexConfig', async (event) => {
    trusted(event)
    return clipboard.writeText((await clientConfig()).codex)
  })
  ipcMain.handle('mcp:copyProviderConfig', async (event, providerId: unknown, kind: unknown = 'snippet') => {
    trusted(event)
    const id = assertProviderId(providerId)
    const provider = findProviderConfig(await clientConfig(), id)
    if (!provider) throw new Error('Không tìm thấy cấu hình cho nhà cung cấp MCP này.')
    const text = kind === 'cli' ? provider.cliCommand : provider.snippet
    if (!text) throw new Error('Nhà cung cấp này không có lệnh CLI tương ứng.')
    return clipboard.writeText(text)
  })
  ipcMain.handle('mcp:installProvider', async (event, providerId: unknown) => {
    trusted(event)
    const id = assertProviderId(providerId)
    return installMcpProviderConfig(id, await clientConfig())
  })
}
