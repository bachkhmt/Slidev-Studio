import type { McpClientConfig } from '../../shared/mcp'

export function buildMcpClientConfig(input: {
  executable: string
  shim: string
  configDir: string
  platform: NodeJS.Platform
}): McpClientConfig {
  const { executable, shim, configDir, platform } = input
  const quote = (value: string) => "'" + value.replaceAll("'", platform === 'win32' ? "''" : "'\\''") + "'"
  const connection: McpClientConfig['connection'] = {
    name: 'slidev-studio',
    command: executable,
    args: [shim],
    env: { ELECTRON_RUN_AS_NODE: '1', SLIDEV_STUDIO_CONFIG_DIR: configDir }
  }
  return {
    connection,
    claude: [
      'claude mcp add --transport stdio -e ELECTRON_RUN_AS_NODE=1',
      `-e ${quote(`SLIDEV_STUDIO_CONFIG_DIR=${configDir}`)} slidev-studio --`,
      quote(executable),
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
