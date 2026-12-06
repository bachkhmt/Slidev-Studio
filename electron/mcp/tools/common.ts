import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import path from 'node:path'
import { z } from 'zod'
import type { ProjectItem } from '../../services/projectStore'
import type { ProcessLogLine, ProcessStatusType } from '../../services/processManager'
import type { CompileEvent } from '../../services/compileErrorParser'
import { readSafeTextFile } from '../../utils/safeTextFile'
import { resolveProjectPath } from '../projectPath'

export interface StudioToolServices {
  projectStore: { getProjects(): Pick<ProjectItem, 'id' | 'name' | 'path' | 'entryFiles'>[]; getConfigDir(): string }
  processManager: {
    getStatus(projectId: string): { status: ProcessStatusType; port?: number; url?: string; error?: string } | null
    getLogs(projectId: string): ProcessLogLine[] | Promise<ProcessLogLine[]>
    getCompileErrors(projectId: string): Omit<Extract<CompileEvent, { type: 'error' }>, 'type' | 'raw' | 'column'>[]
  }
  userData: string
  onCall?: (tool: string, projectId: string | undefined, ms: number, ok: boolean) => void
  readTimeoutMs?: number
}

export const projectInput = { projectId: z.string().min(1) }

export class ToolError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly details = {}
  ) {
    super(message)
  }
}

export function toolHandler<T extends { projectId?: string }>(
  services: StudioToolServices,
  tool: string,
  run: (input: T, signal: AbortSignal) => unknown,
  timeoutMs = services.readTimeoutMs ?? 10_000
): (input: T) => Promise<CallToolResult> {
  return async (input) => {
    const start = performance.now()
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let ok = false
    try {
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new ToolError('TIMEOUT', 'The tool timed out.'))
          controller.abort()
        }, timeoutMs)
      })
      const data = await Promise.race([timeout, Promise.resolve().then(() => run(input, controller.signal))])
      const text = JSON.stringify(data)
      ok = true
      return { content: [{ type: 'text', text }] }
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      const failure =
        error instanceof ToolError
          ? error
          : message.startsWith('PATH_DENIED:')
            ? new ToolError('PATH_DENIED', 'Path is not accessible to MCP.')
            : (error as NodeJS.ErrnoException)?.code === 'ENOENT'
              ? new ToolError('NOT_FOUND', 'File not found.')
              : new ToolError('INTERNAL', 'The tool could not complete the request.')
      return {
        isError: true,
        content: [
          { type: 'text', text: JSON.stringify({ code: failure.code, message: failure.message, ...failure.details }) }
        ]
      }
    } finally {
      clearTimeout(timer)
      services.onCall?.(tool, input.projectId, Math.round(performance.now() - start), ok)
    }
  }
}

export function getProject(services: StudioToolServices, projectId: string) {
  const project = services.projectStore.getProjects().find(({ id }) => id === projectId)
  if (!project) throw new ToolError('PROJECT_NOT_FOUND', 'Project is not registered.')
  return project
}

export async function projectFile(services: StudioToolServices, projectRoot: string, file: string) {
  const normalized = file.replace(/\\/g, '/')
  if (normalized.split('/').includes('..') || /^[a-z][a-z\d+.-]*:/i.test(normalized))
    throw new ToolError('PATH_DENIED', 'Path is not accessible to MCP.')
  return resolveProjectPath(
    { projectRoot, deniedRoots: [services.projectStore.getConfigDir(), services.userData] },
    normalized
  )
}

export async function readProjectText(file: string) {
  const result = await readSafeTextFile(file, true)
  if (result.kind === 'binary') throw new ToolError('BINARY_FILE', 'Only UTF-8 text files can be read.')
  if (result.kind !== 'text') throw new ToolError('FILE_TOO_LARGE', 'File exceeds the 2 MB text limit.')
  return { content: result.content, diskHash: result.diskHash!, size: result.size }
}

export function relativeFile(root: string, file: string): string {
  return path.relative(root, file).split(path.sep).join('/')
}
