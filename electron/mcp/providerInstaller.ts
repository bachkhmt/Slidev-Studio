import fs from 'fs-extra'
import os from 'node:os'
import path from 'node:path'
import type { McpClientConfig, McpInstallResult, McpProviderId } from '../../shared/mcp'
import { atomicWriteFile } from '../utils/atomicWrite'

export interface ProviderPathContext {
  platform?: NodeJS.Platform
  homeDir?: string
  env?: NodeJS.ProcessEnv
}

export function resolveProviderConfigPath(
  providerId: McpProviderId,
  context: ProviderPathContext = {}
): string | null {
  const platform = context.platform ?? process.platform
  const homeDir = context.homeDir ?? os.homedir()
  const env = context.env ?? process.env

  switch (providerId) {
    case 'codex':
      return path.join(homeDir, '.codex', 'config.toml')
    case 'claude-desktop':
      if (platform === 'darwin') {
        return path.join(homeDir, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
      }
      if (platform === 'win32') {
        const appData = env.APPDATA || path.join(homeDir, 'AppData', 'Roaming')
        return path.join(appData, 'Claude', 'claude_desktop_config.json')
      }
      return path.join(homeDir, '.config', 'Claude', 'claude_desktop_config.json')
    case 'gemini-cli':
      return path.join(homeDir, '.gemini', 'settings.json')
    case 'antigravity':
      return path.join(homeDir, '.gemini', 'antigravity', 'mcp_config.json')
    case 'opencode':
      return path.join(homeDir, '.config', 'opencode', 'opencode.json')
    case 'cursor':
      return path.join(homeDir, '.cursor', 'mcp.json')
    case 'claude-code':
    case 'vscode':
      return null
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isTargetCodexSection(header: string, serverName: string): boolean {
  const normalized = header.trim().replace(/^\[+|\]+$/g, '').trim()
  const escaped = serverName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`^mcp_servers\\s*\\.\\s*(?:${escaped}|"${escaped}"|'${escaped}')(?:\\s*\\.|$)`)
  return pattern.test(normalized)
}

function parseTomlSectionHeader(line: string): string | null {
  const trimmed = line.trim()
  if (!trimmed.startsWith('[')) return null
  const isArrayTable = trimmed.startsWith('[[')
  const openLen = isArrayTable ? 2 : 1
  let inQuote: '"' | "'" | null = null
  let escaped = false
  for (let i = openLen; i < trimmed.length; i++) {
    const ch = trimmed[i]
    if (inQuote) {
      if (escaped) {
        escaped = false
        continue
      }
      if (inQuote === '"' && ch === '\\') {
        escaped = true
        continue
      }
      if (ch === inQuote) inQuote = null
      continue
    }
    if (ch === '"' || ch === "'") {
      inQuote = ch
      continue
    }
    if (ch === ']') {
      const closeLen = isArrayTable ? (trimmed[i + 1] === ']' ? 2 : 0) : 1
      if (!closeLen) return null
      const rest = trimmed.slice(i + closeLen).trim()
      if (rest && !rest.startsWith('#')) return null
      const header = trimmed.slice(openLen, i).trim()
      return header ? header : null
    }
  }
  return null
}

function updateMultilineState(
  line: string,
  state: { tripleQuote: '"""' | "'''" | null; bracketDepth: number }
): void {
  let i = 0
  let inSingleQuote: '"' | "'" | null = null
  let escaped = false
  while (i < line.length) {
    if (state.tripleQuote) {
      if (state.tripleQuote === '"""' && line[i] === '\\') {
        i += 2
        continue
      }
      if (line.startsWith(state.tripleQuote, i)) {
        state.tripleQuote = null
        i += 3
        continue
      }
      i += 1
      continue
    }
    const ch = line[i]
    if (inSingleQuote) {
      if (escaped) {
        escaped = false
        i += 1
        continue
      }
      if (inSingleQuote === '"' && ch === '\\') {
        escaped = true
        i += 1
        continue
      }
      if (ch === inSingleQuote) inSingleQuote = null
      i += 1
      continue
    }
    if (ch === '#') break
    if (line.startsWith('"""', i) || line.startsWith("'''", i)) {
      state.tripleQuote = line.slice(i, i + 3) as '"""' | "'''"
      i += 3
      continue
    }
    if (ch === '"' || ch === "'") {
      inSingleQuote = ch
      i += 1
      continue
    }
    if (ch === '[') state.bracketDepth += 1
    else if (ch === ']' && state.bracketDepth > 0) state.bracketDepth -= 1
    i += 1
  }
}

export function mergeCodexToml(existingText: string, codexSnippet: string, serverName: string): string {
  const clean = existingText.replace(/^\uFEFF/, '')
  const newline = clean.includes('\r\n') ? '\r\n' : '\n'
  const lines = clean ? clean.split(/\r?\n/) : []
  const kept: string[] = []
  let skipping = false
  const parseState: { tripleQuote: '"""' | "'''" | null; bracketDepth: number } = {
    tripleQuote: null,
    bracketDepth: 0
  }

  for (const line of lines) {
    const canBeHeader = !parseState.tripleQuote && parseState.bracketDepth === 0
    const header = canBeHeader ? parseTomlSectionHeader(line) : null
    if (header !== null) {
      skipping = isTargetCodexSection(header, serverName)
      if (skipping) {
        while (kept.length > 0 && kept[kept.length - 1].trim() === '') kept.pop()
        continue
      }
    } else {
      updateMultilineState(line, parseState)
    }
    if (!skipping) kept.push(line)
  }

  while (kept.length > 0 && kept[kept.length - 1].trim() === '') kept.pop()
  const blockLines = codexSnippet.trim().split(/\r?\n/)
  const combined = kept.length > 0 ? [...kept, '', ...blockLines] : blockLines
  return combined.join(newline) + newline
}

export function mergeJsonProviderConfig(
  existingText: string | null,
  providerId: Exclude<McpProviderId, 'codex' | 'claude-code' | 'vscode'>,
  connection: McpClientConfig['connection']
): string {
  let root: Record<string, unknown>
  const clean = existingText?.replace(/^\uFEFF/, '') ?? null
  if (clean === null || clean.trim() === '') {
    root = providerId === 'opencode' ? { $schema: 'https://opencode.ai/config.json' } : {}
  } else {
    let parsed: unknown
    try {
      parsed = JSON.parse(clean)
    } catch {
      throw new Error(
        'Tệp cấu hình hiện tại không phải JSON chuẩn (có thể có chú thích hoặc lỗi cú pháp). Hãy sao chép cấu hình và dán thủ công để tránh mất dữ liệu.'
      )
    }
    if (!isPlainObject(parsed)) {
      throw new Error('Tệp cấu hình hiện tại không phải đối tượng JSON hợp lệ. Hãy sao chép và dán thủ công.')
    }
    root = parsed
  }

  if (providerId === 'opencode') {
    if (root.mcp !== undefined && !isPlainObject(root.mcp)) {
      throw new Error('Trường "mcp" trong opencode.json không đúng định dạng đối tượng.')
    }
    const mcp = (root.mcp as Record<string, unknown> | undefined) ?? {}
    if (mcp.servers !== undefined && !isPlainObject(mcp.servers)) {
      throw new Error('Trường "mcp.servers" trong opencode.json không đúng định dạng đối tượng.')
    }
    const servers = (mcp.servers as Record<string, unknown> | undefined) ?? {}
    if (connection.name in mcp) {
      delete mcp[connection.name]
    }
    servers[connection.name] = {
      type: 'local',
      command: [connection.command, ...connection.args],
      environment: { ...connection.env }
    }
    mcp.servers = servers
    root.mcp = mcp
  } else {
    if (root.mcpServers !== undefined && !isPlainObject(root.mcpServers)) {
      throw new Error('Trường "mcpServers" trong tệp cấu hình không đúng định dạng đối tượng.')
    }
    const mcpServers = (root.mcpServers as Record<string, unknown> | undefined) ?? {}
    mcpServers[connection.name] = {
      command: connection.command,
      args: [...connection.args],
      env: { ...connection.env }
    }
    root.mcpServers = mcpServers
  }

  return JSON.stringify(root, null, 2) + '\n'
}

export async function installMcpProviderConfig(
  providerId: McpProviderId,
  config: McpClientConfig,
  context: ProviderPathContext = {}
): Promise<McpInstallResult> {
  const filePath = resolveProviderConfigPath(providerId, context)
  if (!filePath) {
    throw new Error('Provider này không hỗ trợ tự động ghi tệp cấu hình; hãy sao chép lệnh hoặc đoạn cấu hình.')
  }

  let existingText: string | null = null
  const existingStat = await fs.lstat(filePath).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (existingStat) {
    if (existingStat.isSymbolicLink() || !existingStat.isFile()) {
      throw new Error('Không thể ghi vào tệp cấu hình vì đây là liên kết tượng trưng hoặc không phải tệp thường.')
    }
    existingText = await fs.readFile(filePath, 'utf8')
  }

  const nextText =
    providerId === 'codex'
      ? mergeCodexToml(existingText ?? '', config.codex, config.connection.name)
      : mergeJsonProviderConfig(
          existingText,
          providerId as Exclude<McpProviderId, 'codex' | 'claude-code' | 'vscode'>,
          config.connection
        )

  if (existingText !== null && existingText === nextText) {
    return { providerId, filePath, action: 'unchanged' }
  }

  let backupPath: string | undefined
  if (existingText !== null) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    backupPath = `${filePath}.slidev-backup-${stamp}`
    await atomicWriteFile(backupPath, existingText, { mode: 0o600 })
  }

  await atomicWriteFile(filePath, nextText, { mode: 0o600 })
  return {
    providerId,
    filePath,
    action: existingText === null ? 'created' : 'updated',
    backupPath
  }
}
