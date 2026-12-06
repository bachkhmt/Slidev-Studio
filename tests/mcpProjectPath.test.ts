import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveProjectPath, type McpPathScope } from '../electron/mcp/projectPath'

// Layout:
//   base/project/slides.md, pages/intro.md, config/mcp/endpoint.json (a config dir *inside* the project)
//   base/other/slides.md, base/secret.txt
let base: string
let scope: McpPathScope
const caseInsensitive = process.platform === 'darwin' || process.platform === 'win32'

beforeAll(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'mcp-path-')))
  const project = join(base, 'project')
  await mkdir(join(project, 'pages'), { recursive: true })
  await mkdir(join(project, 'config', 'mcp'), { recursive: true })
  await mkdir(join(base, 'other'), { recursive: true })
  await writeFile(join(project, 'slides.md'), '# s')
  await writeFile(join(project, 'pages', 'intro.md'), '# i')
  await writeFile(join(project, 'config', 'mcp', 'endpoint.json'), '{"token":"x"}')
  await writeFile(join(base, 'other', 'slides.md'), '# o')
  await writeFile(join(base, 'secret.txt'), 'secret')
  if (process.platform !== 'win32') {
    await symlink(join(base, 'secret.txt'), join(project, 'link-out.md'))
    await symlink(join(project, 'config'), join(project, 'link-config'))
    await symlink(join(project, 'pages'), join(project, 'link-pages'))
  }
  scope = { projectRoot: project, deniedRoots: [join(project, 'config')] }
})
afterAll(async () => {
  await rm(base, { recursive: true, force: true })
})

describe('resolveProjectPath (MCP path guard, A4)', () => {
  it('resolves existing and not-yet-existing files inside the project to absolute paths', async () => {
    expect(await resolveProjectPath(scope, 'slides.md')).toBe(join(base, 'project', 'slides.md'))
    expect(await resolveProjectPath(scope, 'pages/intro.md')).toBe(join(base, 'project', 'pages', 'intro.md'))
    expect(await resolveProjectPath(scope, 'pages/new/deck.md')).toBe(
      join(base, 'project', 'pages', 'new', 'deck.md')
    )
    expect(await resolveProjectPath(scope, './pages/../slides.md')).toBe(join(base, 'project', 'slides.md'))
  })

  it.each([
    ['empty', ''],
    ['blank', '   '],
    ['the project root itself', '.'],
    ['a parent escape', '../other/slides.md'],
    ['a nested parent escape', 'pages/../../secret.txt'],
    ['a POSIX absolute path', '/etc/passwd'],
    ['a Windows drive path', 'C:\\Windows\\win.ini'],
    ['a Windows drive-relative path', 'C:secret.txt'],
    ['a UNC path', '\\\\server\\share\\x.md'],
    ['a NUL byte', 'slides.md\0.png'],
    ['the config dir', 'config/mcp/endpoint.json'],
    ['the config dir root', 'config'],
    ['.git internals', '.git/config'],
    ['nested .git with other casing', 'pages/.GIT/HEAD'],
    ['.env', '.env'],
    ['.env variants', 'pages/.env.local'],
    ['.env with other casing', '.ENV']
  ])('denies %s', async (_label, input) => {
    await expect(resolveProjectPath(scope, input)).rejects.toThrow(/^PATH_DENIED/)
  })

  it('denies non-string input', async () => {
    await expect(resolveProjectPath(scope, undefined as unknown as string)).rejects.toThrow(/^PATH_DENIED/)
    await expect(resolveProjectPath(scope, 42 as unknown as string)).rejects.toThrow(/^PATH_DENIED/)
  })

  it('denies an absolute path even when it points inside the project', async () => {
    await expect(resolveProjectPath(scope, join(base, 'project', 'slides.md'))).rejects.toThrow(/^PATH_DENIED/)
  })

  it.runIf(caseInsensitive)('denies the config dir spelled with other casing', async () => {
    await expect(resolveProjectPath(scope, 'CONFIG/mcp/endpoint.json')).rejects.toThrow(/^PATH_DENIED/)
  })

  it.runIf(process.platform !== 'win32')('follows symlinks: denies links leading out of the project', async () => {
    await expect(resolveProjectPath(scope, 'link-out.md')).rejects.toThrow(/^PATH_DENIED/)
  })

  it.runIf(process.platform !== 'win32')('follows symlinks: denies links leading into a denied root', async () => {
    await expect(resolveProjectPath(scope, 'link-config/mcp/endpoint.json')).rejects.toThrow(/^PATH_DENIED/)
  })

  it.runIf(process.platform !== 'win32')('allows a symlink that stays inside the project', async () => {
    expect(await resolveProjectPath(scope, 'link-pages/intro.md')).toBe(join(base, 'project', 'pages', 'intro.md'))
  })

  it('denies when the project root is itself inside a denied root', async () => {
    const nested = { projectRoot: join(base, 'project', 'config'), deniedRoots: [join(base, 'project', 'config')] }
    await expect(resolveProjectPath(nested, 'mcp/endpoint.json')).rejects.toThrow(/^PATH_DENIED/)
  })
})
