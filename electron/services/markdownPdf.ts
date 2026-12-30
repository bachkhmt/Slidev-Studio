import { BrowserWindow, session } from 'electron'
import fs from 'fs-extra'
import path from 'path'
import { fileURLToPath, pathToFileURL } from 'url'
import { markdownReportHtml } from './markdownReport'
import { paginateMarkdownReport } from './markdownPagination'
import { canonicalPath, samePath } from '../utils/path'

const PRINT_PARTITION = 'report-print'
const activeReportFiles = new Set<string>()
let printSessionConfigured = false

function ensurePrintSession(): void {
  if (printSessionConfigured) return
  printSessionConfigured = true
  const printSession = session.fromPartition(PRINT_PARTITION)
  printSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
  printSession.webRequest.onBeforeRequest((request, callback) => {
    if (request.url.startsWith('data:')) {
      callback({ cancel: false })
      return
    }
    if (request.url.startsWith('file://')) {
      try {
        const requestedPath = fileURLToPath(request.url)
        for (const allowed of activeReportFiles) {
          if (samePath(requestedPath, allowed)) {
            callback({ cancel: false })
            return
          }
        }
      } catch {
        // invalid file URL
      }
    }
    callback({ cancel: true })
  })
}

export async function markdownPdf(root: string, input: string, output: string, signal: AbortSignal): Promise<Buffer> {
  const html = await markdownReportHtml(root, await fs.readFile(input, 'utf8'))
  if (signal.aborted) throw new Error('Đã hủy cập nhật PDF.')
  const file = canonicalPath(path.join(output, 'report.html'))
  await fs.writeFile(file, html, 'utf8')
  const url = pathToFileURL(file).href
  ensurePrintSession()
  activeReportFiles.add(file)
  const window = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      partition: PRINT_PARTITION
    }
  })
  let timedOut = false
  const cancel = () => {
    if (!window.isDestroyed()) window.destroy()
  }
  signal.addEventListener('abort', cancel, { once: true })
  const timer = setTimeout(() => {
    timedOut = true
    cancel()
  }, 30000)
  try {
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.on('will-navigate', (event) => event.preventDefault())
    await window.loadURL(url)
    await window.webContents.executeJavaScript(`(${paginateMarkdownReport.toString()})()`)
    if (signal.aborted) throw new Error('Đã hủy cập nhật PDF.')
    return await window.webContents.printToPDF({
      printBackground: true,
      preferCSSPageSize: true,
      pageSize: 'A4',
      margins: { top: 0, bottom: 0, left: 0, right: 0 }
    })
  } catch (error) {
    if (signal.aborted) throw new Error('Đã hủy cập nhật PDF.')
    if (timedOut) throw new Error('Quá 30 giây khi dàn trang và xuất PDF Markdown.')
    throw error
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', cancel)
    activeReportFiles.delete(file)
    cancel()
  }
}
