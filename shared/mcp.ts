export interface McpStatus {
  running: boolean
  port: number | null
  lastConnectedAt: number | null
  lastCallAt: number | null
  failed: boolean
}

export interface McpClientConfig {
  claude: string
  codex: string
  connection: { name: string; command: string; args: [string]; env: Record<string, string> }
}
