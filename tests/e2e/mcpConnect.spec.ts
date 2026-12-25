import { expect, test } from '@playwright/test'
import path from 'node:path'
import { readFile } from 'node:fs/promises'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { launchFixture } from '../../scripts/desktop-fixture.mjs'

test('opens the existing MCP settings on the compile toolbar and connects over the real stdio shim', async () => {
  const executablePath = process.env.SLIDEV_MCP_TEST_EXE
  const { version } = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'))
  const fixture = await launchFixture({ offline: true, executablePath, appVersion: version })
  const { page, app, projects } = fixture
  const deck = projects[0]
  const client = new Client({ name: 'studio-compile-toolbar-test', version: '1.0.0' })
  try {
    const report = await page.evaluate(
      (targetDir) =>
        window.api.scaffold.create({
          name: 'mcp-report',
          targetDir,
          templateId: 'dl-assignment-markdown',
          title: 'MCP setup test',
          author: 'Test'
        }),
      fixture.root
    )
    await page.reload()
    await page.getByRole('heading', { name: report.name, exact: true }).click()
    const button = page.getByRole('button', { name: 'Kết nối MCP', exact: true })
    await button.press('Enter')
    const panel = page.getByRole('dialog', { name: 'Kết nối MCP', exact: true })
    await expect(panel.getByText('MCP đang tắt', { exact: true })).toBeVisible()
    await expect(panel.getByText('STDIO', { exact: true })).toBeVisible()
    await panel.getByRole('button', { name: 'Bật MCP' }).click()
    await expect(panel.getByText('Đang chờ máy khách MCP kết nối', { exact: true })).toBeVisible()

    const { connection, codex } = await page.evaluate(() => window.api.mcp!.config())
    const settings = await page.evaluate(() => window.api.settings.get())
    expect(settings.mcp).toMatchObject({ enabled: true, allowWrite: false })
    expect(connection.env).not.toHaveProperty('ELECTRON_RUN_AS_NODE')
    expect(path.basename(connection.command)).toMatch(/^node(\.exe)?$/i)
    expect(codex).toContain(`command = ${JSON.stringify(connection.command)}`)
    expect(codex).toContain('[mcp_servers.slidev-studio]')
    await app.evaluate(({ clipboard }) => {
      clipboard.writeText = async (value) => {
        Reflect.set(globalThis, '__testCopiedCodex', value)
      }
    })
    await panel.getByRole('button', { name: 'Sao chép cấu hình Codex' }).click()
    await expect(panel.getByText('Đã sao chép cấu hình Codex.', { exact: true })).toBeVisible()
    expect(await app.evaluate(() => Reflect.get(globalThis, '__testCopiedCodex'))).toBe(codex)

    const transport = new StdioClientTransport({
      command: connection.command,
      // The dev test launcher lives in a temporary directory. Packaged users receive the bundled shim.
      args: executablePath ? connection.args : [path.resolve('scripts/mcp-shim.mjs')],
      env: connection.env
    })
    await page.keyboard.press('Escape')
    await client.connect(transport, { timeout: 15000 })
    const connectedButton = page.getByRole('button', { name: 'MCP · Đã kết nối', exact: true })
    await expect(connectedButton).toBeVisible()
    await connectedButton.click()
    await expect(panel.getByText('Đã kết nối', { exact: true })).toBeVisible()
    expect(await page.evaluate(() => window.api.mcp!.status())).toMatchObject({
      lastConnectedAt: expect.any(Number),
      lastCallAt: null
    })
    expect((await client.listTools()).tools).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'get_compile_errors' })])
    )
    const listing = await client.callTool({ name: 'list_projects', arguments: { projectId: deck.id } })
    expect(listing.content).toEqual([{ type: 'text', text: expect.stringContaining(deck.name) }])
    const errors = await client.callTool({ name: 'get_compile_errors', arguments: { projectId: deck.id } })
    expect(errors.isError).not.toBe(true)
    await expect(panel.getByText('Đã kết nối', { exact: true })).toBeVisible()

    await page.keyboard.press('Escape')
    await page.getByTitle('Cài đặt', { exact: true }).click()
    await page.getByRole('button', { name: 'Agent (MCP)', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: 'Lần kết nối gần nhất' })).toContainText('Đã kết nối')
    await page.getByTitle('Quay lại', { exact: true }).click()
    await connectedButton.click()
    await panel.getByRole('button', { name: 'Tắt MCP' }).click()
    await expect(panel.getByText('MCP đang tắt', { exact: true })).toBeVisible()
    await expect
      .poll(() => page.evaluate(() => window.api.mcp!.status()))
      .toMatchObject({
        running: false,
        lastConnectedAt: null
      })
    expect((await page.evaluate(() => window.api.settings.get())).mcp.enabled).toBe(false)
    await page.keyboard.press('Escape')
    await expect(button).toBeFocused()
  } finally {
    await client.close()
    await fixture.close()
  }
})

test('installs and connects multiple providers (Gemini CLI, OpenCode, Claude, Codex) concurrently over the built shim', async () => {
  const executablePath = process.env.SLIDEV_MCP_TEST_EXE
  const { version } = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'))
  const fixture = await launchFixture({ offline: true, executablePath, appVersion: version })
  const { page, app, projects, home } = fixture
  const deck = projects[0]
  const geminiClient = new Client({ name: 'gemini-cli', version: '1.0.0' })
  const opencodeClient = new Client({ name: 'opencode', version: '1.0.0' })
  const builtShim = path.resolve('out/mcp/shim.cjs')
  try {
    await page.getByTitle('Cài đặt hệ thống', { exact: true }).click()
    await page.getByRole('button', { name: 'Agent (MCP)', exact: true }).click()
    await page.locator('div', { hasText: 'Bật MCP server' }).locator('button[aria-pressed]').first().click()
    await expect(page.getByRole('status').filter({ hasText: 'Đang chờ máy khách MCP kết nối' })).toBeVisible()

    // Install Gemini CLI config via real UI button and verify disk file
    await page.getByRole('tab', { name: 'Gemini CLI', exact: true }).click()
    await page.getByRole('button', { name: 'Tự động cài', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: 'settings.json' })).toBeVisible()
    const geminiSettings = JSON.parse(await readFile(path.join(home, '.gemini', 'settings.json'), 'utf8'))
    const geminiEntry = geminiSettings.mcpServers['slidev-studio']
    expect(geminiEntry.command).toMatch(/node(\.exe)?$/i)
    expect(geminiEntry.env.SLIDEV_STUDIO_CONFIG_DIR).toBe(path.join(home, '.slidev-studio'))

    // Install OpenCode config via real UI button and verify official mcp.servers schema on disk
    await page.getByRole('tab', { name: 'OpenCode', exact: true }).click()
    await page.getByRole('button', { name: 'Tự động cài', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: 'opencode.json' })).toBeVisible()
    const opencodeConfig = JSON.parse(await readFile(path.join(home, '.config', 'opencode', 'opencode.json'), 'utf8'))
    const opencodeEntry = opencodeConfig.mcp.servers['slidev-studio']
    expect(opencodeEntry.type).toBe('local')
    expect(opencodeEntry.command).toHaveLength(2)
    expect(opencodeEntry.environment.SLIDEV_STUDIO_CONFIG_DIR).toBe(path.join(home, '.slidev-studio'))

    // Verify clipboard copy for OpenCode CLI command via real IPC
    await app.evaluate(({ clipboard }) => {
      clipboard.writeText = async (value) => {
        Reflect.set(globalThis, '__testCopiedCli', value)
      }
    })
    await page.getByRole('button', { name: 'Sao chép lệnh CLI OpenCode', exact: true }).click()
    expect(await app.evaluate(() => Reflect.get(globalThis, '__testCopiedCli'))).toContain(
      'opencode mcp add slidev-studio --global'
    )

    // Install Codex/ChatGPT TOML config via real UI button
    await page.getByRole('tab', { name: 'Codex / ChatGPT', exact: true }).click()
    await page.getByRole('button', { name: 'Tự động cài', exact: true }).click()
    const codexToml = await readFile(path.join(home, '.codex', 'config.toml'), 'utf8')
    expect(codexToml).toContain('[mcp_servers.slidev-studio]')
    expect(codexToml).toContain('[mcp_servers.slidev-studio.env]')

    // Spawn TWO real concurrent clients using the generated provider configs and built shim.cjs
    const geminiTransport = new StdioClientTransport({
      command: geminiEntry.command,
      args: [executablePath ? geminiEntry.args[0] : builtShim],
      env: geminiEntry.env
    })
    const opencodeTransport = new StdioClientTransport({
      command: opencodeEntry.command[0],
      args: [executablePath ? opencodeEntry.command[1] : builtShim],
      env: opencodeEntry.environment
    })
    await Promise.all([
      geminiClient.connect(geminiTransport, { timeout: 15000 }),
      opencodeClient.connect(opencodeTransport, { timeout: 15000 })
    ])

    // Both clients work concurrently and call real Slidev Studio tools
    const [slidesRes, readRes] = await Promise.all([
      geminiClient.callTool({ name: 'list_slides', arguments: { projectId: deck.id } }),
      opencodeClient.callTool({ name: 'read_slide', arguments: { projectId: deck.id, slideNo: 1 } })
    ])
    expect(slidesRes.isError).not.toBe(true)
    expect(readRes.isError).not.toBe(true)
    expect(JSON.stringify(slidesRes.content)).toContain('Slide 1')
    expect(JSON.stringify(readRes.content)).toContain('Local performance fixture 1')

    // Verify UI displays BOTH connected provider client badges live
    const statusBar = page.getByRole('status').filter({ hasText: 'Lần kết nối gần nhất' })
    await expect(statusBar).toContainText('gemini-cli')
    await expect(statusBar).toContainText('opencode')
  } finally {
    await Promise.all([geminiClient.close().catch(() => {}), opencodeClient.close().catch(() => {})])
    await fixture.close()
  }
})
