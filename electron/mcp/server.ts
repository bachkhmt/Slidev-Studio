import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { McpServerContext } from './runtime'
import type { StudioToolServices } from './tools/common'
import { registerFileTools } from './tools/files'
import { registerProjectTools } from './tools/projects'
import { registerSlideTools } from './tools/slides'
import { registerEditTools } from './tools/edits'

/**
 * Builds the Slidev Studio MCP server for one request. Tools are registered here
 * (plan section 4): phase 1 read-only tools, then phase 2 write tools that must check
 * `context.allowWrite`. Every tool that takes a path resolves it with
 * `resolveProjectPath` (electron/mcp/projectPath.ts).
 */
export function createStudioServer(
  context: McpServerContext,
  appVersion: string,
  services: StudioToolServices
): McpServer {
  const server = new McpServer(
    { name: 'slidev-studio', version: appVersion },
    {
      instructions:
        'Slidev Studio: read and edit the Slidev decks registered in the app. ' +
        (context.allowWrite ? 'Write tools are enabled.' : 'Read-only: the user has not enabled write tools.')
    }
  )
  registerProjectTools(server, services)
  registerSlideTools(server, services)
  registerFileTools(server, services)
  registerEditTools(server, context, services)
  return server
}
