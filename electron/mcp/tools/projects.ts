import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import path from 'node:path'
import { z } from 'zod'
import { stripAnsi } from '../../utils/stripAnsi'
import { getProject, projectFile, projectInput, relativeFile, toolHandler, type StudioToolServices } from './common'

export function registerProjectTools(server: McpServer, services: StudioToolServices): void {
  server.registerTool(
    'list_projects',
    { description: 'List registered projects.', inputSchema: { projectId: projectInput.projectId.optional() } },
    toolHandler(services, 'list_projects', ({ projectId }) => {
      const projects = projectId ? [getProject(services, projectId)] : services.projectStore.getProjects()
      return projects.map(({ id, name, path, entryFiles, kind }) => ({
        id,
        name,
        kind: kind || 'slidev',
        path,
        entryFiles,
        status: services.processManager.getStatus(id)?.status ?? 'idle'
      }))
    })
  )
  server.registerTool(
    'get_status',
    { description: 'Get the preview process status.', inputSchema: projectInput },
    toolHandler(services, 'get_status', ({ projectId }) => {
      getProject(services, projectId)
      const { status, url, port, error } = services.processManager.getStatus(projectId) ?? { status: 'idle' }
      return { status, url, port, error: error?.slice(0, 1000) }
    })
  )
  server.registerTool(
    'get_compile_errors',
    { description: 'Get open preview compilation errors.', inputSchema: projectInput },
    toolHandler(services, 'get_compile_errors', async ({ projectId }) => {
      const project = getProject(services, projectId)
      return Promise.all(
        services.processManager.getCompileErrors(projectId).map(async ({ summary, file, line, slideNo }) => {
          const relative = file && (path.isAbsolute(file) ? relativeFile(project.path, file) : file)
          const accessible = relative && (await projectFile(services, project.path, relative).catch(() => null))
          return { summary, line, slideNo, file: accessible ? relative : undefined }
        })
      )
    })
  )
  server.registerTool(
    'get_logs',
    {
      description: 'Get recent preview logs, optionally after a sequence number.',
      inputSchema: {
        ...projectInput,
        sinceSeq: z.int().nonnegative().optional(),
        limit: z.int().min(1).max(200).default(200)
      }
    },
    toolHandler(services, 'get_logs', async ({ projectId, sinceSeq, limit }) => {
      getProject(services, projectId)
      const logs = await services.processManager.getLogs(projectId)
      return (
        sinceSeq === undefined ? logs.slice(-limit) : logs.filter(({ seq }) => seq > sinceSeq).slice(0, limit)
      ).map((line) => ({ ...line, text: stripAnsi(line.text).slice(0, 1000) }))
    })
  )
}
