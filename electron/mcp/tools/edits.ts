import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { McpServerContext } from '../runtime'
import { guardedWrite } from '../../utils/guardedWrite'
import { assertTextWrite } from '../../utils/safeTextFile'
import { validatePreviewProject } from '../../utils/validatePreviewProject'
import { deckInput, indexDeck, locateSlide } from './slides'
import {
  getProject,
  hashText,
  projectFile,
  projectInput,
  readProjectText,
  ToolError,
  toolHandler,
  type StudioToolServices
} from './common'

const editInput = { content: z.string(), expectedHash: z.string().regex(/^[a-f0-9]{64}$/) }
const deniedDirty = () => new ToolError('EDITOR_DIRTY', 'Save or discard the unsaved editor draft before writing.')
const stale = (diskHash: string) =>
  new ToolError('STALE', 'The file changed on disk. Read it again before writing.', { diskHash })

function requireWrite(context: McpServerContext, services: StudioToolServices) {
  if (!context.allowWrite) throw new ToolError('WRITE_DISABLED', 'The user has not enabled MCP writes.')
  if (!services.edits) throw new ToolError('UNAVAILABLE', 'MCP writes are not available.')
  return services.edits
}

function startsWithUnwrappedFrontmatter(next: string): boolean {
  const match = /^([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m.exec(next)
  if (!match) return false
  const lines = match[1].replace(/\r\n/g, '\n').split('\n').filter((line, idx, arr) => idx < arr.length - 1 || line !== '')
  if (!lines.length || !lines[0].trim()) return false
  let sawKey = false
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) continue
    if (!sawKey && /^#{1,6}\s/.test(trimmed)) return false
    if (trimmed.startsWith('#')) continue
    if (/^[A-Za-z_][\w.-]*\s*:(?:\s|$)/.test(trimmed)) {
      sawKey = true
      continue
    }
    if (sawKey && (/^\s+/.test(line) || /^-\s+/.test(trimmed) || /^[\[{}\]]/.test(trimmed))) continue
    return false
  }
  return sawKey
}

function replaceSlide(text: string, start: number, end: number, next: string): string {
  const lines = text.split(/(?<=\n)/)
  const prefix = lines.slice(0, start - 1).join('')
  const suffix = lines.slice(end).join('')
  const newline = text.includes('\r\n') ? '\r\n' : '\n'
  const opening = /^\s*---[ \t]*\r?\n(?=[\s\S]*?^---[ \t]*\r?$)/m.exec(next)
  const hasWrappedFrontmatter = opening?.index === 0
  const hasFrontmatter = hasWrappedFrontmatter || startsWithUnwrappedFrontmatter(next)
  const replacement = (hasWrappedFrontmatter ? next.slice(opening[0].length) : next).replace(/\r?\n/g, newline)
  const leadingBlank = !hasFrontmatter && !/^[ \t]*\r?\n/.test(replacement) ? newline : ''
  const trailingNewline = suffix && replacement && !replacement.endsWith('\n') ? newline : ''
  return prefix + leadingBlank + replacement + trailingNewline + suffix
}

async function save(
  context: McpServerContext,
  services: StudioToolServices,
  edits: NonNullable<StudioToolServices['edits']>,
  project: ReturnType<typeof getProject>,
  file: string,
  target: string,
  content: string,
  expectedHash: string,
  signal: AbortSignal,
  verifyDeck?: () => Promise<void>
) {
  let compileCheckpoint = 0
  try {
    await guardedWrite(target, content, undefined, (checkStamp) =>
      edits.writeFile(project.path, target, content, async () => {
        if (edits.drafts.isDirty(target)) throw deniedDirty()
        await edits.drafts.assertClean?.(target)
        if ((await projectFile(services, project.path, file)) !== target)
          throw new ToolError('PATH_DENIED', 'The file path changed before writing.')
        if (verifyDeck) await verifyDeck()
        await assertTextWrite(target, content)
        const { diskHash } = await readProjectText(target)
        if (diskHash !== expectedHash) throw stale(diskHash)
        await checkStamp()
        signal.throwIfAborted()
        requireWrite(context, services)
        if (edits.drafts.isDirty(target)) throw deniedDirty()
        compileCheckpoint = services.processManager.captureCompileCheckpoint?.(project.id) ?? 0
      })
    )
  } catch (error) {
    if (error instanceof ToolError) throw error
    if (error instanceof Error) {
      if (error.message.startsWith('Đang xử lý một thao tác cộng tác') || error.message.startsWith('Đang đồng bộ/gửi bài'))
        throw new ToolError('COLLAB_BUSY', 'A collaboration operation is in progress; retry later.')
      if (error.message.startsWith('BUSY:'))
        throw new ToolError('BUSY', 'Another write holds the file lock; retry later.')
      if (
        error.message.includes('vượt giới hạn 2 MB') ||
        error.message.includes('nhị phân') ||
        error.message.includes('tệp văn bản')
      )
        throw new ToolError('INVALID_CONTENT', error.message)
      if (
        error.message.includes('section') ||
        error.message.includes('đăng nhập GitHub') ||
        error.message.includes('slides.md')
      )
        throw new ToolError('COLLAB_DENIED', error.message)
    }
    throw error
  }
  edits.compileCheckpoints?.set(project.id, compileCheckpoint)
  edits.drafts.externalWrite(target)
  return { file, diskHash: hashText(content), compileCheckpoint }
}

export function registerEditTools(server: McpServer, context: McpServerContext, services: StudioToolServices): void {
  server.registerTool(
    'write_file',
    {
      description: 'Replace an existing UTF-8 file, guarded by the last diskHash from read_file.',
      inputSchema: { ...projectInput, ...editInput, path: z.string() }
    },
    toolHandler(services, 'write_file', async ({ projectId, path, content, expectedHash }, signal) => {
      const edits = requireWrite(context, services)
      const project = getProject(services, projectId)
      const target = await projectFile(services, project.path, path)
      return save(context, services, edits, project, path, target, content, expectedHash, signal)
    })
  )
  server.registerTool(
    'update_slide',
    {
      description: 'Replace one slide (except slide 1), guarded by its source file diskHash.',
      inputSchema: { ...deckInput, ...editInput, slideNo: z.int().positive() }
    },
    toolHandler(services, 'update_slide', async ({ projectId, entryFile, slideNo, content, expectedHash }, signal) => {
      const edits = requireWrite(context, services)
      const deck = await indexDeck(services, projectId, entryFile)
      if (slideNo === 1) throw new ToolError('HEADMATTER', 'Use write_file for slide 1 and deck headmatter.')
      const span = deck.index[slideNo - 1]
      if (!span) throw new ToolError('SLIDE_NOT_FOUND', 'Slide number is not in the deck.')
      const { range, file, target, disk } = await locateSlide(services, deck, span)
      if (edits.drafts.isDirty(target)) throw deniedDirty()
      if (disk.diskHash !== expectedHash) throw stale(disk.diskHash)
      const updated = span.src
        ? content
        : replaceSlide(disk.content, range.contentStartLine, range.contentEndLine ?? range.endLine, content)
      return save(
        context,
        services,
        edits,
        deck.project,
        file,
        target,
        updated,
        expectedHash,
        signal,
        span.src && target !== deck.entryPath
          ? async () => {
              const updatedDeck = await indexDeck(services, projectId, entryFile)
              if (updatedDeck.entryPath !== deck.entryPath || updatedDeck.disk.diskHash !== deck.disk.diskHash) {
                throw new ToolError('DECK_CHANGED', 'The deck changed after resolving the source slide; read it again.')
              }
            }
          : undefined
      )
    })
  )
  for (const [tool, method] of [
    ['start_preview', 'start'],
    ['restart_preview', 'restart']
  ] as const) {
    server.registerTool(
      tool,
      {
        description: `${method === 'start' ? 'Start' : 'Restart'} a registered Slidev preview without installing packages.`,
        inputSchema: deckInput
      },
      toolHandler(
        services,
        tool,
        async ({ projectId, entryFile }, signal) => {
          requireWrite(context, services)
          const project = getProject(services, projectId)
          const entry = entryFile ?? project.entryFiles[0]
          if (!entry || (project.kind && project.kind !== 'slidev'))
            throw new ToolError('INVALID_DECK', 'The project has no Slidev entry.')
          await projectFile(services, project.path, entry)
          try {
            validatePreviewProject(entry)
          } catch {
            throw new ToolError('INVALID_DECK', 'Invalid Slidev entry file.')
          }
          if (!project.entryFiles.includes(entry)) throw new ToolError('INVALID_DECK', 'The entry must be registered.')
          if (!services.processManager[method]) throw new ToolError('UNAVAILABLE', 'Preview control is not available.')
          signal.throwIfAborted()
          requireWrite(context, services)
          try {
            const { port, url } = await services.processManager[method](projectId, project.path, entry, {
              allowInstall: false
            })
            return { status: 'running', port, url }
          } catch {
            return { status: 'error', error: 'Preview could not start. See get_status and get_logs.' }
          }
        },
        90_000
      )
    )
  }
  server.registerTool(
    'wait_for_compile',
    {
      description: 'Wait for a compile result after the last MCP write or an explicit compileCheckpoint.',
      inputSchema: { ...projectInput, sinceSeq: z.int().nonnegative().optional() }
    },
    toolHandler(
      services,
      'wait_for_compile',
      async ({ projectId, sinceSeq }, signal) => {
        getProject(services, projectId)
        const after = sinceSeq ?? services.edits?.compileCheckpoints?.get(projectId)
        if (after === undefined)
          throw new ToolError('NO_CHECKPOINT', 'No MCP write checkpoint is available for this project.')
        if (!services.processManager.waitForCompile)
          throw new ToolError('UNAVAILABLE', 'Compile monitoring is not available.')
        return services.processManager.waitForCompile(projectId, after, signal)
      },
      20_000
    )
  )
}
