import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import path from 'node:path'
import { z } from 'zod'
import { parseSlideIndex, resolveSlideFile, type SlideSourceRange } from '../../../src/lib/slideIndex'
import {
  getProject,
  projectFile,
  projectInput,
  readDraftFields,
  readProjectText,
  relativeFile,
  ToolError,
  toolHandler,
  type StudioToolServices
} from './common'

export const deckInput = { ...projectInput, entryFile: z.string().optional() }

export async function indexDeck(services: StudioToolServices, projectId: string, entryFile?: string) {
  const project = getProject(services, projectId)
  const entry = entryFile ?? project.entryFiles[0]
  if (!entry) throw new ToolError('NOT_FOUND', 'The project has no entry file.')
  const entryPath = await projectFile(services, project.path, entry)
  const disk = await readProjectText(entryPath)
  const entryRelative = path.posix.normalize(entry.replace(/\\/g, '/'))
  const index = parseSlideIndex(disk.content, entryRelative, (_entry, source) => source, true)
  return { project, entryPath, entryRelative, disk, index }
}

export async function locateSlide(
  services: StudioToolServices,
  deck: Awaited<ReturnType<typeof indexDeck>>,
  range: SlideSourceRange
) {
  if (!range.src) return { range, file: deck.entryRelative, target: deck.entryPath, disk: deck.disk }
  const root = deck.project.path
  const raw = range.src.replace(/\\/g, '/')
  if (/^[\/]/.test(raw) || /^[a-z][a-z\d+.-]*:/i.test(raw) || raw.split('/').includes('..'))
    throw new ToolError('PATH_DENIED', 'Slide source must be project-relative.')
  const entry = path.resolve(root, deck.entryRelative).split(path.sep).join('/')
  const file = relativeFile(root, resolveSlideFile(entry, root, `./${raw}`))
  const target = await projectFile(services, root, file)
  const disk = target === deck.entryPath ? deck.disk : await readProjectText(target)
  return {
    range: {
      ...range,
      startLine: 1,
      contentStartLine: 1,
      endLine: linesOf(disk.content).length,
      contentEndLine: linesOf(disk.content).length
    },
    file,
    target,
    disk
  }
}

const linesOf = (text: string) => text.split(/\r?\n/)
const slideLines = (disk: string, range: SlideSourceRange) =>
  linesOf(disk).slice(range.contentStartLine - 1, range.contentEndLine ?? range.endLine)

export function registerSlideTools(server: McpServer, services: StudioToolServices): void {
  server.registerTool(
    'list_slides',
    {
      description: 'Index slides in a deck; line numbers are one-based, inclusive.',
      inputSchema: deckInput
    },
    toolHandler(services, 'list_slides', async ({ projectId, entryFile }) => {
      const deck = await indexDeck(services, projectId, entryFile)
      const slides = []
      const deckLines = linesOf(deck.disk.content)
      for (const span of deck.index) {
        const { range, file, disk } = await locateSlide(services, deck, span)
        const lines = (span.src ? linesOf(disk.content) : deckLines).slice(range.startLine - 1, range.endLine)
        const title =
          lines
            .map((line) => line.match(/^\s*#\s+(.+)$/)?.[1])
            .find(Boolean)
            ?.trim()
            .slice(0, 200) ?? null
        slides.push({ no: range.no, file, startLine: range.startLine, endLine: range.endLine, title })
      }
      return slides
    })
  )
  server.registerTool(
    'read_slide',
    {
      description: 'Read a slide and its full source file SHA-256 (diskHash).',
      inputSchema: { ...deckInput, slideNo: z.int().positive() }
    },
    toolHandler(services, 'read_slide', async ({ projectId, entryFile, slideNo }) => {
      const deck = await indexDeck(services, projectId, entryFile)
      const span = deck.index[slideNo - 1]
      if (!span) throw new ToolError('SLIDE_NOT_FOUND', 'Slide number is not in the deck.')
      const { range, file, disk, target } = await locateSlide(services, deck, span)
      const content = span.src
        ? disk.content
        : slideLines(disk.content, range).join(disk.content.includes('\r\n') ? '\r\n' : '\n')
      return {
        ...range,
        src: undefined,
        file,
        content,
        diskHash: disk.diskHash,
        ...(await readDraftFields(services, target))
      }
    })
  )
}
