import path from 'path'
import fs from 'fs-extra'
import { execa } from 'execa'
import { dataDir } from '../utils/dataDir'

export type PandocVersion = [number, number]

export function parsePandocVersion(stdout: string): PandocVersion | undefined {
  const match = stdout.match(/\bpandoc(?:\.exe)?\s+(\d+)\.(\d+)/i)
  if (!match) return undefined
  return [Number(match[1]), Number(match[2])]
}

function isAtLeast(version: PandocVersion, major: number, minor: number): boolean {
  return version[0] > major || (version[0] === major && version[1] >= minor)
}

const cachedVersions = new Map<string, PandocVersion>()

export function cachedPandocVersion(command: string): PandocVersion | undefined {
  return cachedVersions.get(command)
}

export async function pandocCommand(): Promise<string> {
  const managed = path.join(dataDir(), 'runtimes', 'pandoc', process.platform === 'win32' ? 'pandoc.exe' : 'pandoc')
  const candidates = (await fs.pathExists(managed)) ? [managed, 'pandoc'] : ['pandoc']
  for (const candidate of candidates) {
    try {
      const { stdout } = await execa(candidate, ['--version'], { timeout: 5000, windowsHide: true })
      const version = parsePandocVersion(stdout)
      if (version && !isAtLeast(version, 2, 15)) {
        throw new Error(
          `Pandoc ${version[0]}.${version[1]} quá cũ (cần >= 2.15 để hỗ trợ --sandbox). Hãy cập nhật Pandoc.`
        )
      }
      if (version) cachedVersions.set(candidate, version)
      return candidate
    } catch (error) {
      if ((error as Error).message.includes('--sandbox')) throw error
    }
  }
  throw new Error('Chưa tìm thấy Pandoc. Hãy cài Pandoc (>= 2.15) và mở lại Slidev Studio để biên dịch BK_style2_md.')
}

export function pandocArgs(input: string, layout: string, output: string, version?: PandocVersion): string[] {
  // Pandoc 3.8 replaced --no-highlight with --syntax-highlighting=none.
  const highlightFlag = !version || isAtLeast(version, 3, 8) ? '--syntax-highlighting=none' : '--no-highlight'
  return [
    '--sandbox',
    '--from=markdown+raw_tex+smart-auto_identifiers',
    '--to=latex',
    '--top-level-division=section',
    highlightFlag,
    '--wrap=none',
    '--natbib',
    '--template',
    layout,
    '--output',
    output,
    input
  ]
}
