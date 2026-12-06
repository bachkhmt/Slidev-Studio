import { taskRegistry } from '../services/taskRegistry'
import path from 'path'
import { ipcMain, BrowserWindow } from 'electron'
import { scaffolder, TemplateInfo } from '../services/scaffolder'
import { ProjectItem } from '../services/projectStore'

export function registerScaffoldIpc(): void {
  ipcMain.handle('scaffold:cancel', (event, targetDir: string, name: string) =>
    taskRegistry.cancel(`scaffold:${path.resolve(targetDir, name)}`, event.sender.id)
  )
  ipcMain.handle('scaffold:listTemplates', async (): Promise<TemplateInfo[]> => {
    return scaffolder.listTemplates()
  })

  ipcMain.handle(
    'scaffold:create',
    async (
      event,
      options: {
        name: string
        targetDir: string
        templateId: string
        title: string
        author: string
        customTheme?: string
      }
    ): Promise<ProjectItem> => {
      const win = BrowserWindow.fromWebContents(event.sender)
      return taskRegistry.run(`scaffold:${path.resolve(options.targetDir, options.name)}`, event.sender, (signal) =>
        scaffolder.createProject(options, win, signal)
      )
    }
  )
}
