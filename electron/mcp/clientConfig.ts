import type { McpClientConfig } from '../../shared/mcp'

export function buildMcpClientConfig(input: {
  executable: string
  shim: string
  configDir: string
  platform: NodeJS.Platform
}): McpClientConfig {
  const { executable, shim, configDir, platform } = input
  const quote = (value: string) => "'" + value.replaceAll("'", platform === 'win32' ? "''" : "'\\''") + "'"
  return {
    claude: [
      'claude mcp add --transport stdio -e ELECTRON_RUN_AS_NODE=1',
      `-e ${quote(`SLIDEV_STUDIO_CONFIG_DIR=${configDir}`)} slidev-studio --`,
      quote(executable),
      quote(shim)
    ].join(' '),
    codex: [
      '[mcp_servers.slidev-studio]',
      `command = ${JSON.stringify(executable)}`,
      `args = [${JSON.stringify(shim)}]`,
      '',
      '[mcp_servers.slidev-studio.env]',
      'ELECTRON_RUN_AS_NODE = "1"',
      `SLIDEV_STUDIO_CONFIG_DIR = ${JSON.stringify(configDir)}`
    ].join('\n')
  }
}
