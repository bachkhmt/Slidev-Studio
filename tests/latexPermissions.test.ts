import { expect, it, vi } from 'vitest'
import { registerReportsIpc } from '../electron/ipc/reports.ipc'

const api = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => Promise<unknown>>(),
  compile: vi.fn(),
  prompt: vi.fn(),
  frame: {}
}))
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (...args: unknown[]) => Promise<unknown>) => api.handlers.set(channel, fn) },
  BrowserWindow: { fromWebContents: () => ({ webContents: { mainFrame: api.frame } }) },
  dialog: { showMessageBox: api.prompt }
}))
vi.mock('../electron/services/projectStore', () => ({
  projectStore: { getProject: () => ({ kind: 'latex', path: process.cwd(), entryFiles: ['paper.tex'], trusted: true }) }
}))
vi.mock('../electron/services/compilerRuntime', () => ({ compilerRuntime: {} }))
vi.mock('../electron/services/reportManager', () => ({ reportManager: { subscribe: vi.fn(), compile: api.compile } }))
vi.mock('../electron/services/latexEngine', async (load) => ({
  ...(await load<typeof import('../electron/services/latexEngine')>()),
  texLive: () => ({ engines: ['xelatex'] })
}))

it('requires explicit TeX Live approval even for a trusted Slidev folder', async () => {
  registerReportsIpc()
  const run = api.handlers.get('reports:compile')!
  const event = { sender: {}, senderFrame: api.frame }
  await expect(run(event, 'id', 'paper.tex', true, 'xelatex')).rejects.toThrow('thủ công')
  await expect(run(event, 'id', 'paper.tex', false, 'lualatex')).rejects.toThrow('thủ công')
  expect(api.prompt).not.toHaveBeenCalled()
  api.prompt.mockResolvedValueOnce({ response: 0 })
  await expect(run(event, 'id', 'paper.tex', false, 'xelatex')).rejects.toThrow('Đã hủy')
  expect(api.compile).not.toHaveBeenCalled()
  api.prompt.mockResolvedValueOnce({ response: 1 })
  await run(event, 'id', 'paper.tex', false, 'xelatex')
  expect(api.prompt).toHaveBeenCalledTimes(2)
  expect(api.compile).toHaveBeenCalledTimes(1)
})
