import { app, clipboard, ipcMain, type WebContents } from 'electron'
import path from 'node:path'
import { buildMcpClientConfig, findMcpNode } from '../mcp/clientConfig'
import type { createMcpController } from '../mcp/controller'
import { projectStore } from '../services/projectStore'
import { buildEnv } from '../utils/env'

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
}
