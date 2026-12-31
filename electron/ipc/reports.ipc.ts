import type { CompileOptions } from '../../shared/reports'
import { ipcMain, BrowserWindow, dialog } from 'electron'
import fs from 'fs-extra'
import path from 'path'
import { projectStore } from '../services/projectStore'
import { reportManager, readReportPdf } from '../services/reportManager'
import { compilerRuntime } from '../services/compilerRuntime'
import { loadSync } from '../services/latexTools'
import { isSystemEngine, texLive } from '../services/latexEngine'
import { canonicalPath, samePath } from '../utils/path'

function projectFor(id: string, entry?: string) {
  const project = projectStore.getProject(id)
  if (!project || (project.kind !== 'latex' && project.kind !== 'markdown-report'))
    throw new Error('Dự án báo cáo chưa được đăng ký.')
  if (entry && !project.entryFiles.includes(entry)) throw new Error('File chính chưa được đăng ký trong báo cáo.')
  return project
}

function rootFor(id: string, entry?: string) {
  return projectFor(id, entry).path
}

export function registerReportsIpc() {
  // The report API grants native access only to the application window's main frame.
  const handle = (channel: string, action: (event: Electron.IpcMainInvokeEvent, ...args: any[]) => unknown) => {
    ipcMain.handle(channel, (event, ...args) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!win || event.senderFrame !== win.webContents.mainFrame) throw new Error('Nguồn yêu cầu không hợp lệ.')
      return action(event, ...args)
    })
  }
  const approved = new Set<string>()
  handle('reports:compiler', async () => {
    const { installations, engines } = texLive()
    return { ...(await compilerRuntime.info()), engines, installations }
  })
  handle('reports:latexPreview', async (_event, id: string, entry: string) => {
    const project = projectFor(id, entry)
    if (project.kind !== 'latex') throw new Error('Cần dự án LaTeX.')
    const pdf = await readReportPdf(project.path, entry)
    const points = pdf ? await loadSync(project.path, await reportManager.pdfPath(project.path, entry), pdf) : []
    return { pdf, points }
  })
  handle('reports:installCompiler', () => compilerRuntime.install())
  handle('reports:status', (_event, id: string) => {
    rootFor(id)
    return reportManager.status(id)
  })
  handle(
    'reports:compile',
    async (
      event,
      id: string,
      entry: string,
      automatic = false,
      engine: unknown = 'tectonic',
      options: CompileOptions = {}
    ) => {
      const project = projectFor(id, entry)
      if (!options || (options.installation !== undefined && typeof options.installation !== 'string'))
        throw new Error('Bản TeX Live không hợp lệ.')
      const clean = options.clean === true
      if (engine !== 'tectonic') {
        const live = texLive(options.installation)
        if (options.installation !== undefined && !live.binary)
          throw new Error('Không tìm thấy bản TeX Live đã chọn. Hãy chọn lại bộ biên dịch.')
        if (
          !isSystemEngine(engine) ||
          project.kind !== 'latex' ||
          automatic !== false ||
          !live.engines.includes(engine)
        )
          throw new Error('TeX Live chỉ dùng khi biên dịch thủ công với bộ biên dịch đã cài.')
        const root = canonicalPath(project.path)
        if (!approved.has(root)) {
          const result = await dialog.showMessageBox(BrowserWindow.fromWebContents(event.sender)!, {
            type: 'warning',
            buttons: ['Hủy', 'Cho phép trong phiên này'],
            defaultId: 0,
            cancelId: 0,
            message: 'Bạn có tin cậy dự án này để dùng TeX Live?',
            detail:
              root +
              '\nTeX Live chạy trên máy: có thể đọc tệp hệ thống, ghi đè tệp trong thư mục dự án hoặc gọi công cụ phụ. Chỉ tiếp tục với nguồn bạn tin cậy.'
          })
          if (result.response !== 1) throw new Error('Đã hủy biên dịch bằng TeX Live.')
          if (canonicalPath(projectFor(id, entry).path) !== root) throw new Error('Thư mục dự án đã thay đổi.')
          approved.add(root)
        }
        return reportManager.compile(id, root, entry, undefined, engine, { installation: live.id, clean })
      }
      // Pandoc reports can contain raw TeX. Compile them only after an explicit action.
      if (project.reportRenderer === 'pandoc-latex' && automatic) return reportManager.status(id)
      return reportManager.compile(id, project.path, entry, project.reportRenderer)
    }
  )
  handle('reports:cancel', (_event, id: string) => {
    rootFor(id)
    return reportManager.cancel(id)
  })
  handle('reports:readPdf', async (_event, id: string, entry: string, reference = false) => {
    return readReportPdf(rootFor(id, entry), entry, reference)
  })
  handle('reports:exportPdf', async (event, id: string, entry: string) => {
    const root = rootFor(id, entry)
    if (reportManager.status(id).state !== 'ready' || reportManager.status(id).entry !== entry)
      throw new Error('Hãy biên dịch báo cáo thành công trước khi xuất PDF.')
    const source = await reportManager.pdfPath(root, entry)
    const bytes = await readReportPdf(root, entry)
    if (!bytes) throw new Error('Không tìm thấy PDF đã biên dịch.')
    const { canceled, filePath } = await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender)!, {
      title: 'Lưu báo cáo PDF',
      defaultPath: path.join(root, `${path.basename(entry, path.extname(entry))}.pdf`),
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    })
    if (canceled || !filePath) return null
    // A save dialog authorizes this destination, but may never overwrite report source/assets.
    if (!filePath.toLowerCase().endsWith('.pdf') || (await fs.lstat(filePath).catch(() => undefined))?.isSymbolicLink())
      throw new Error('Hãy chọn tên file PDF để bảo vệ file nguồn báo cáo.')
    if (!samePath(source, filePath)) await fs.writeFile(filePath, bytes)
    return filePath
  })
  reportManager.subscribe((snapshot) => {
    for (const win of BrowserWindow.getAllWindows())
      if (!win.isDestroyed()) win.webContents.send('reports:changed', snapshot)
  })
}
