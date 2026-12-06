import type { ElectronApplication, Page } from '@playwright/test'

const isMac = process.platform === 'darwin'

export const editorKeys = {
  selectAll: isMac ? 'Meta+a' : 'Control+a',
  paste: isMac ? 'Meta+v' : 'Control+v',
  documentEnd: isMac ? 'Meta+ArrowDown' : 'Control+End',
  undo: isMac ? 'Meta+z' : 'Control+z',
  redo: isMac ? 'Meta+Shift+z' : 'Control+y'
} as const

export async function closeMainWindow(f: { app: ElectronApplication; page: Page }): Promise<void> {
  // On macOS, closing the last window keeps the Electron app alive in the dock;
  // on Windows/Linux, closeCoordinator terminates the app process directly.
  const closed = isMac ? f.page.waitForEvent('close') : f.app.waitForEvent('close')
  await f.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  await closed
}
