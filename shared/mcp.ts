export interface McpStatus {
  running: boolean
  port: number | null
  lastCallAt: number | null
  failed: boolean
}

export interface McpClientConfig {
  claude: string
  codex: string
}
