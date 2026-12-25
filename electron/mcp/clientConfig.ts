import { access, constants, stat } from 'node:fs/promises'
import path from 'node:path'
import type { McpClientConfig } from '../../shared/mcp'

// MCP clients can start the shim during discovery even when Studio is closed.
// Never use the Electron GUI executable, even if the client drops its environment.
export async function findMcpNode(searchPath: string): Promise<string> {
  const name = process.platform === 'win32' ? 'node.exe' : 'node'
  for (const dir of searchPath.split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue
    const candidate = path.join(dir, name)
    try {
      await access(candidate, constants.X_OK)
      if ((await stat(candidate)).isFile()) return candidate
    } catch {
      // Try the next entry in Studio's PATH.
    }
  }
  return name
}

export function buildMcpClientConfig(input: {
  nodeExecutable: string
  shim: string
  configDir: string
  platform: NodeJS.Platform
}): McpClientConfig {
  const { nodeExecutable, shim, configDir, platform } = input
  const quote = (value: string) => "'" + value.replaceAll("'", platform === 'win32' ? "''" : "'\\''") + "'"
  const connection: McpClientConfig['connection'] = {
    name: 'slidev-studio',
    command: nodeExecutable,
    args: [shim],
    env: { SLIDEV_STUDIO_CONFIG_DIR: configDir }
  }
  return {
    connection,
    claude: [
      'claude mcp add --transport stdio',
      `-e ${quote(`SLIDEV_STUDIO_CONFIG_DIR=${configDir}`)} slidev-studio --`,
      quote(nodeExecutable),
      quote(shim)
    ].join(' '),
    codex: [
      `[mcp_servers.${connection.name}]`,
      `command = ${JSON.stringify(connection.command)}`,
      `args = ${JSON.stringify(connection.args)}`,
      '',
      `[mcp_servers.${connection.name}.env]`,
      ...Object.entries(connection.env).map(([key, value]) => `${key} = ${JSON.stringify(value)}`)
    ].join('\n')
  }
}
