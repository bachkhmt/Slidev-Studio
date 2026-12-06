import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { McpServerContext } from './runtime'

/**
 * Builds the Slidev Studio MCP server for one request. Tools are registered here
 * (plan section 4): phase 1 read-only tools, then phase 2 write tools that must check
 * `context.allowWrite`. Every tool that takes a path resolves it with
 * `resolveProjectPath` (electron/mcp/projectPath.ts).
 */
export function createStudioServer(context: McpServerContext, appVersion: string): McpServer {
  const server = new McpServer(
    { name: 'slidev-studio', version: appVersion },
    {
      instructions:
        'Slidev Studio: read and edit the Slidev decks registered in the app. ' +
        (context.allowWrite ? 'Write tools are enabled.' : 'Read-only: the user has not enabled write tools.')
    }
  )
  return server
}
