import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import {
  getProject,
  projectFile,
  projectInput,
  readDraftFields,
  readProjectText,
  toolHandler,
  type StudioToolServices
} from './common'

export function registerFileTools(server: McpServer, services: StudioToolServices): void {
  server.registerTool(
    'read_file',
    {
      description: 'Read a UTF-8 file within the project (up to 2 MB).',
      inputSchema: { ...projectInput, path: z.string() }
    },
    toolHandler(services, 'read_file', async ({ projectId, path }) => {
      const project = getProject(services, projectId)
      const file = await projectFile(services, project.path, path)
      return { ...(await readProjectText(file)), ...(await readDraftFields(services, file)) }
    })
  )
}
