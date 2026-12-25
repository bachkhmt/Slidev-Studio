// Electron entry point: creates every case with the app's own services and compiles it.
import { app } from 'electron'
import path from 'node:path'
import fs from 'node:fs/promises'
import { dataDir } from '../../electron/utils/dataDir'
import { CASES, type TemplateCase } from './cases'

export interface GeneratedCase {
  id: string
  pdf?: string
  error?: string
}

const run = process.env.TEMPLATE_CHECK_RUN!
app.dock?.hide()
// The Markdown renderer closes its only window after each PDF; Electron would quit there.
app.on('window-all-closed', () => {})

async function main() {
  // The project store writes when it loads, so check where it writes first.
  const relative = path.relative(run, dataDir())
  if (!run || relative.startsWith('..') || path.isAbsolute(relative))
    throw new Error(`Thư mục dữ liệu nằm ngoài thư mục kiểm tra: ${dataDir()}`)
  const { Scaffolder } = await import('../../electron/services/scaffolder')
  const { ReportManager } = await import('../../electron/services/reportManager')
  const scaffolder = new Scaffolder()
  const manager = new ReportManager()

  const generate = async (item: TemplateCase): Promise<GeneratedCase> => {
    try {
      const project = await scaffolder.createProject({
        name: item.id,
        targetDir: path.join(run, 'projects'),
        templateId: item.template,
        title: item.title,
        author: item.author
      } as Parameters<typeof scaffolder.createProject>[0])
      const entry = project.entryFiles[0]
      const main = path.join(project.path, entry)
      await fs.writeFile(main, item.edit(await fs.readFile(main, 'utf8')))
      const result = await manager.compile(item.id, project.path, entry, project.reportRenderer)
      if (result.state !== 'ready') return { id: item.id, error: result.error || `Trạng thái ${result.state}` }
      const pdf = path.join(run, `${item.id}.pdf`)
      await fs.copyFile(await manager.pdfPath(project.path, entry), pdf)
      return { id: item.id, pdf, error: result.warning }
    } catch (error) {
      return { id: item.id, error: error instanceof Error ? error.message : String(error) }
    }
  }
  const results: GeneratedCase[] = []
  const queue = [...CASES]
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let item = queue.shift(); item; item = queue.shift()) results.push(await generate(item))
    })
  )
  await fs.writeFile(path.join(run, 'results.json'), JSON.stringify(results))
}

app
  .whenReady()
  .then(main)
  .then(
    () => app.exit(0),
    (error) => {
      console.error(error)
      app.exit(1)
    }
  )
