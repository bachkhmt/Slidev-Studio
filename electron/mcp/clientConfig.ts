import { access, constants, stat } from 'node:fs/promises'
import path from 'node:path'
import type { McpClientConfig, McpProviderConfig, McpProviderId } from '../../shared/mcp'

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

function claudeDesktopTargetLabel(platform: NodeJS.Platform): string {
  if (platform === 'darwin') return '~/Library/Application Support/Claude/claude_desktop_config.json'
  if (platform === 'win32') return '%APPDATA%\\Claude\\claude_desktop_config.json'
  return '~/.config/Claude/claude_desktop_config.json'
}

function homeLabel(platform: NodeJS.Platform, ...segments: string[]): string {
  return platform === 'win32' ? ['%USERPROFILE%', ...segments].join('\\') : ['~', ...segments].join('/')
}

export function buildMcpClientConfig(input: {
  nodeExecutable: string
  shim: string
  configDir: string
  platform: NodeJS.Platform
}): McpClientConfig {
  const { nodeExecutable, shim, configDir, platform } = input
  // On Windows, double quotes work in both cmd.exe and PowerShell; POSIX shells use single quotes.
  const quote = (value: string) =>
    platform === 'win32'
      ? '"' + value.replaceAll('"', '\\"') + '"'
      : "'" + value.replaceAll("'", "'\\''") + "'"
  const connection: McpClientConfig['connection'] = {
    name: 'slidev-studio',
    command: nodeExecutable,
    args: [shim],
    env: { SLIDEV_STUDIO_CONFIG_DIR: configDir }
  }
  const envArg = quote(`SLIDEV_STUDIO_CONFIG_DIR=${configDir}`)
  const claude = [
    'claude mcp add --transport stdio',
    `-e ${envArg} ${connection.name} --`,
    quote(nodeExecutable),
    quote(shim)
  ].join(' ')
  const codex = [
    `[mcp_servers.${connection.name}]`,
    `command = ${JSON.stringify(connection.command)}`,
    `args = ${JSON.stringify(connection.args)}`,
    '',
    `[mcp_servers.${connection.name}.env]`,
    ...Object.entries(connection.env).map(([key, value]) => `${key} = ${JSON.stringify(value)}`)
  ].join('\n')
  const codexCli = [
    `codex mcp add --env ${envArg} ${connection.name} --`,
    quote(nodeExecutable),
    quote(shim)
  ].join(' ')
  const geminiCli = [
    `gemini mcp add --scope user -e ${envArg} ${connection.name}`,
    quote(nodeExecutable),
    quote(shim)
  ].join(' ')
  const opencodeCli = [
    `opencode mcp add ${connection.name} --global --env ${envArg} --`,
    quote(nodeExecutable),
    quote(shim)
  ].join(' ')

  const standardJson = JSON.stringify(
    {
      mcpServers: {
        [connection.name]: {
          command: connection.command,
          args: connection.args,
          env: connection.env
        }
      }
    },
    null,
    2
  )

  const opencodeJson = JSON.stringify(
    {
      $schema: 'https://opencode.ai/config.json',
      mcp: {
        servers: {
          [connection.name]: {
            type: 'local',
            command: [connection.command, ...connection.args],
            environment: connection.env
          }
        }
      }
    },
    null,
    2
  )

  const vscodeJson = JSON.stringify(
    {
      servers: {
        [connection.name]: {
          type: 'stdio',
          command: connection.command,
          args: connection.args,
          env: connection.env
        }
      }
    },
    null,
    2
  )

  const providers: McpProviderConfig[] = [
    {
      id: 'codex',
      label: 'Codex / ChatGPT',
      format: 'toml',
      targetLabel: homeLabel(platform, '.codex', 'config.toml'),
      snippet: codex,
      cliCommand: codexCli,
      hint: 'Dùng cho Codex CLI/App và ChatGPT Desktop (chế độ Codex / Work). Lưu cấu hình, khởi động lại ứng dụng rồi kiểm tra bằng /mcp.',
      canInstall: true
    },
    {
      id: 'claude-code',
      label: 'Claude Code',
      format: 'cli',
      targetLabel: 'Terminal (CLI)',
      snippet: claude,
      hint: 'Chạy lệnh trong terminal (thêm --scope user để áp dụng toàn cục), sau đó gõ /mcp trong Claude Code để kiểm tra.',
      canInstall: false
    },
    {
      id: 'claude-desktop',
      label: 'Claude Desktop',
      format: 'json',
      targetLabel: claudeDesktopTargetLabel(platform),
      snippet: standardJson,
      hint: 'Bấm Tự động cài hoặc dán khối slidev-studio vào mcpServers trong claude_desktop_config.json, rồi thoát hẳn và mở lại Claude Desktop.',
      canInstall: true
    },
    {
      id: 'gemini-cli',
      label: 'Gemini CLI',
      format: 'json',
      targetLabel: homeLabel(platform, '.gemini', 'settings.json'),
      snippet: standardJson,
      cliCommand: geminiCli,
      hint: 'Bấm Tự động cài vào settings.json hoặc chạy lệnh CLI bên dưới, rồi khởi động lại Gemini CLI và kiểm tra bằng /mcp.',
      canInstall: true
    },
    {
      id: 'antigravity',
      label: 'Antigravity',
      format: 'json',
      targetLabel: homeLabel(platform, '.gemini', 'antigravity', 'mcp_config.json'),
      snippet: standardJson,
      hint: 'Bấm Tự động cài hoặc dán vào mcp_config.json của Antigravity, sau đó tải lại hoặc khởi động lại Antigravity.',
      canInstall: true
    },
    {
      id: 'opencode',
      label: 'OpenCode',
      format: 'json',
      targetLabel: homeLabel(platform, '.config', 'opencode', 'opencode.json'),
      snippet: opencodeJson,
      cliCommand: opencodeCli,
      hint: 'Bấm Tự động cài vào opencode.json (hỗ trợ chuẩn mcp.servers mới nhất) hoặc chạy lệnh CLI bên dưới, rồi khởi động lại OpenCode.',
      canInstall: true
    },
    {
      id: 'vscode',
      label: 'VS Code / Copilot',
      format: 'json',
      targetLabel: '.vscode/mcp.json',
      snippet: vscodeJson,
      hint: 'Dán vào .vscode/mcp.json trong thư mục dự án hoặc User mcp.json của VS Code, rồi bấm Start trên server slidev-studio.',
      canInstall: false
    },
    {
      id: 'cursor',
      label: 'Cursor / JSON chuẩn',
      format: 'json',
      targetLabel: homeLabel(platform, '.cursor', 'mcp.json'),
      snippet: standardJson,
      hint: 'Bấm Tự động cài cho Cursor (~/.cursor/mcp.json) hoặc dán vào mcp_config.json của Windsurf và các client hỗ trợ chuẩn mcpServers.',
      canInstall: true
    }
  ]

  return {
    connection,
    claude,
    codex,
    providers
  }
}

export function findProviderConfig(config: McpClientConfig, providerId: McpProviderId): McpProviderConfig | undefined {
  return config.providers.find((provider) => provider.id === providerId)
}
