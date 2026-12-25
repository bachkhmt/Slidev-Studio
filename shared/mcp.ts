export type McpProviderId =
  | 'codex'
  | 'claude-code'
  | 'claude-desktop'
  | 'gemini-cli'
  | 'antigravity'
  | 'opencode'
  | 'vscode'
  | 'cursor'

export interface McpStatus {
  running: boolean
  port: number | null
  lastConnectedAt: number | null
  lastCallAt: number | null
  failed: boolean
  connectedClients?: string[]
}

export interface McpProviderConfig {
  id: McpProviderId
  label: string
  format: 'toml' | 'json' | 'cli'
  targetLabel: string
  snippet: string
  cliCommand?: string
  hint: string
  canInstall: boolean
}

export interface McpInstallResult {
  providerId: McpProviderId
  filePath: string
  action: 'created' | 'updated' | 'unchanged'
  backupPath?: string
}

export interface McpClientConfig {
  claude: string
  codex: string
  connection: { name: string; command: string; args: [string]; env: Record<string, string> }
  providers: McpProviderConfig[]
}
