import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { buildMcpClientConfig, findProviderConfig } from '../electron/mcp/clientConfig'
import {
  installMcpProviderConfig,
  mergeCodexToml,
  resolveProviderConfigPath
} from '../electron/mcp/providerInstaller'
import { startMcpRuntime, type McpRuntime } from '../electron/mcp/runtime'

describe('multi-provider MCP client config', () => {
  it('generates valid configs for Codex/ChatGPT, Claude, Gemini, Antigravity, OpenCode, VS Code, and Cursor', () => {
    const config = buildMcpClientConfig({
      nodeExecutable: '/usr/local/bin/node',
      shim: '/Applications/Slidev Studio.app/Contents/Resources/mcp/shim.cjs',
      configDir: '/Users/test/.slidev-studio',
      platform: 'darwin'
    })

    expect(config.providers.map((p) => p.id)).toEqual([
      'codex',
      'claude-code',
      'claude-desktop',
      'gemini-cli',
      'antigravity',
      'opencode',
      'vscode',
      'cursor'
    ])
    expect(JSON.stringify(config)).not.toMatch(/ELECTRON_RUN_AS_NODE|Bearer|endpoint\.json|47821/)

    const opencode = JSON.parse(findProviderConfig(config, 'opencode')!.snippet)
    expect(opencode).toEqual({
      $schema: 'https://opencode.ai/config.json',
      mcp: {
        servers: {
          'slidev-studio': {
            type: 'local',
            command: ['/usr/local/bin/node', '/Applications/Slidev Studio.app/Contents/Resources/mcp/shim.cjs'],
            environment: { SLIDEV_STUDIO_CONFIG_DIR: '/Users/test/.slidev-studio' }
          }
        }
      }
    })
    expect(findProviderConfig(config, 'opencode')!.cliCommand).toContain('opencode mcp add slidev-studio --global')

    const gemini = findProviderConfig(config, 'gemini-cli')!
    expect(JSON.parse(gemini.snippet)).toEqual({
      mcpServers: {
        'slidev-studio': {
          command: '/usr/local/bin/node',
          args: ['/Applications/Slidev Studio.app/Contents/Resources/mcp/shim.cjs'],
          env: { SLIDEV_STUDIO_CONFIG_DIR: '/Users/test/.slidev-studio' }
        }
      }
    })
    expect(gemini.cliCommand).toContain('gemini mcp add --scope user')

    const vscode = JSON.parse(findProviderConfig(config, 'vscode')!.snippet)
    expect(vscode).toEqual({
      servers: {
        'slidev-studio': {
          type: 'stdio',
          command: '/usr/local/bin/node',
          args: ['/Applications/Slidev Studio.app/Contents/Resources/mcp/shim.cjs'],
          env: { SLIDEV_STUDIO_CONFIG_DIR: '/Users/test/.slidev-studio' }
        }
      }
    })

    const codex = findProviderConfig(config, 'codex')!
    expect(codex.snippet).toBe(config.codex)
    expect(codex.cliCommand).toContain('codex mcp add')
    expect(findProviderConfig(config, 'claude-code')!.snippet).toBe(config.claude)
  })

  it('resolves OS-specific paths for Claude Desktop and Windows home directories', () => {
    expect(resolveProviderConfigPath('claude-desktop', { platform: 'darwin', homeDir: '/Users/a' })).toBe(
      path.join('/Users/a', 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
    )
    expect(
      resolveProviderConfigPath('claude-desktop', {
        platform: 'win32',
        homeDir: 'C:\\Users\\a',
        env: { APPDATA: 'C:\\Users\\a\\AppData\\Roaming' }
      })
    ).toBe(path.join('C:\\Users\\a\\AppData\\Roaming', 'Claude', 'claude_desktop_config.json'))
    expect(resolveProviderConfigPath('gemini-cli', { platform: 'linux', homeDir: '/home/a' })).toBe(
      path.join('/home/a', '.gemini', 'settings.json')
    )
    expect(resolveProviderConfigPath('opencode', { platform: 'linux', homeDir: '/home/a' })).toBe(
      path.join('/home/a', '.config', 'opencode', 'opencode.json')
    )
    expect(resolveProviderConfigPath('claude-code')).toBeNull()
    expect(resolveProviderConfigPath('vscode')).toBeNull()
  })
})

describe('one-click MCP provider installer', () => {
  let homeDir: string
  const config = buildMcpClientConfig({
    nodeExecutable: '/opt/homebrew/bin/node',
    shim: '/Applications/Slidev Studio.app/Contents/Resources/mcp/shim.cjs',
    configDir: '/Users/test/.slidev-studio',
    platform: 'darwin'
  })

  beforeEach(async () => {
    homeDir = await mkdtemp(path.join(tmpdir(), 'studio-mcp-install-'))
  })

  afterEach(async () => {
    await rm(homeDir, { recursive: true, force: true })
  })

  it('creates and idempotently updates Gemini CLI settings while preserving existing keys', async () => {
    const first = await installMcpProviderConfig('gemini-cli', config, { platform: 'darwin', homeDir })
    expect(first.action).toBe('created')
    expect(first.backupPath).toBeUndefined()

    const second = await installMcpProviderConfig('gemini-cli', config, { platform: 'darwin', homeDir })
    expect(second.action).toBe('unchanged')

    const settingsPath = path.join(homeDir, '.gemini', 'settings.json')
    await writeFile(
      settingsPath,
      JSON.stringify({ theme: 'Dracula', mcpServers: { other: { command: 'npx', args: ['-y', 'foo'] } } }, null, 2)
    )
    const updated = await installMcpProviderConfig('gemini-cli', config, { platform: 'darwin', homeDir })
    expect(updated.action).toBe('updated')
    expect(updated.backupPath).toBeTruthy()
    const merged = JSON.parse(await readFile(settingsPath, 'utf8'))
    expect(merged.theme).toBe('Dracula')
    expect(merged.mcpServers.other).toEqual({ command: 'npx', args: ['-y', 'foo'] })
    expect(merged.mcpServers['slidev-studio']).toEqual({
      command: config.connection.command,
      args: config.connection.args,
      env: config.connection.env
    })
  })

  it('installs OpenCode under mcp.servers and cleans up deprecated top-level mcp entry', async () => {
    const filePath = resolveProviderConfigPath('opencode', { platform: 'darwin', homeDir })!
    const created = await installMcpProviderConfig('opencode', config, { platform: 'darwin', homeDir })
    expect(created.action).toBe('created')

    await writeFile(
      filePath,
      JSON.stringify(
        {
          model: 'anthropic/claude-sonnet-4',
          mcp: {
            'slidev-studio': { type: 'local', command: ['old'] },
            servers: { keep: { type: 'local', command: ['keep-bin'] } }
          }
        },
        null,
        2
      )
    )
    const updated = await installMcpProviderConfig('opencode', config, { platform: 'darwin', homeDir })
    expect(updated.action).toBe('updated')
    const merged = JSON.parse(await readFile(filePath, 'utf8'))
    expect(merged.model).toBe('anthropic/claude-sonnet-4')
    expect(merged.mcp['slidev-studio']).toBeUndefined()
    expect(merged.mcp.servers.keep).toEqual({ type: 'local', command: ['keep-bin'] })
    expect(merged.mcp.servers['slidev-studio']).toEqual({
      type: 'local',
      command: [config.connection.command, ...config.connection.args],
      environment: config.connection.env
    })
  })

  it('merges Codex/ChatGPT TOML while preserving comments and other MCP servers', async () => {
    const existing = [
      '# User Codex config',
      'model = "gpt-5"',
      '',
      '[mcp_servers.other]',
      'command = "npx"',
      'args = ["-y", "other"]',
      '',
      '[mcp_servers.slidev-studio]',
      'command = "/old/path/Slidev Studio"',
      'args = ["/old/shim.cjs"]',
      '',
      '[mcp_servers.slidev-studio.env]',
      'ELECTRON_RUN_AS_NODE = "1"',
      'SLIDEV_STUDIO_CONFIG_DIR = "/old"'
    ].join('\n')
    const merged = mergeCodexToml(existing, config.codex, 'slidev-studio')
    expect(merged).toContain('# User Codex config')
    expect(merged).toContain('[mcp_servers.other]')
    expect(merged).not.toContain('ELECTRON_RUN_AS_NODE')
    expect(merged).toContain(`command = ${JSON.stringify(config.connection.command)}`)

    const installed = await installMcpProviderConfig('codex', config, { platform: 'darwin', homeDir })
    expect(installed.action).toBe('created')
    const written = await readFile(installed.filePath, 'utf8')
    expect(written).toBe(config.codex + '\n')
  })

  it('handles UTF-8 BOM in existing JSON and TOML files cleanly', async () => {
    const geminiPath = resolveProviderConfigPath('gemini-cli', { platform: 'darwin', homeDir })!
    await installMcpProviderConfig('gemini-cli', config, { platform: 'darwin', homeDir })
    await writeFile(geminiPath, '\uFEFF{"theme":"Dark"}\n', 'utf8')
    const geminiResult = await installMcpProviderConfig('gemini-cli', config, { platform: 'darwin', homeDir })
    expect(geminiResult.action).toBe('updated')
    expect(JSON.parse(await readFile(geminiPath, 'utf8'))).toMatchObject({
      theme: 'Dark',
      mcpServers: { 'slidev-studio': { command: config.connection.command } }
    })

    const codexMerged = mergeCodexToml('\uFEFFmodel = "gpt-5"\n', config.codex, 'slidev-studio')
    expect(codexMerged.startsWith('model = "gpt-5"')).toBe(true)
    expect(codexMerged).toContain('[mcp_servers.slidev-studio]')
  })

  it('refuses invalid JSON and symlinks without modifying existing files', async () => {
    const first = await installMcpProviderConfig('antigravity', config, { platform: 'darwin', homeDir })
    await writeFile(first.filePath, '{ /* comment not valid JSON */ }')
    await expect(installMcpProviderConfig('antigravity', config, { platform: 'darwin', homeDir })).rejects.toThrow(
      /JSON/
    )
    expect(await readFile(first.filePath, 'utf8')).toBe('{ /* comment not valid JSON */ }')

    const cursorTarget = path.join(homeDir, 'real.json')
    await writeFile(cursorTarget, '{}')
    const cursorConfig = resolveProviderConfigPath('cursor', { platform: 'darwin', homeDir })!
    await installMcpProviderConfig('cursor', config, { platform: 'darwin', homeDir })
    await rm(cursorConfig)
    await symlink(cursorTarget, cursorConfig)
    await expect(installMcpProviderConfig('cursor', config, { platform: 'darwin', homeDir })).rejects.toThrow(
      /liên kết tượng trưng/
    )
  })
})

describe('multiple concurrent MCP providers', () => {
  let dir: string
  let runtime: McpRuntime | null = null

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'studio-mcp-multi-'))
  })

  afterEach(async () => {
    await runtime?.stop()
    runtime = null
    await rm(dir, { recursive: true, force: true })
  })

  it('tracks distinct connected providers across simultaneous clients', async () => {
    runtime = await startMcpRuntime({
      settings: { enabled: true, port: 0, allowWrite: false },
      configDir: dir,
      appVersion: '1.0.2',
      createServer: () => new McpServer({ name: 'slidev-studio', version: '1.0.2' })
    })
    const { url, token } = JSON.parse(await readFile(path.join(dir, 'mcp', 'endpoint.json'), 'utf8'))
    const headers = { Authorization: `Bearer ${token}` }

    const clients = ['gemini-cli', 'opencode', 'codex'].map((name) => new Client({ name, version: '1.0.0' }))
    try {
      await Promise.all(
        clients.map((client) =>
          client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }))
        )
      )
      expect(runtime!.connectedClients).toEqual(expect.arrayContaining(['gemini-cli', 'opencode', 'codex']))
      expect(runtime!.lastConnectedAt).toEqual(expect.any(Number))
    } finally {
      await Promise.all(clients.map((client) => client.close()))
    }
  })
})
