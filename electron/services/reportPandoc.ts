import path from 'path'
import fs from 'fs-extra'
import { execa } from 'execa'
import { dataDir } from '../utils/dataDir'

export async function pandocCommand(): Promise<string> {
  const managed = path.join(dataDir(), 'runtimes', 'pandoc', process.platform === 'win32' ? 'pandoc.exe' : 'pandoc')
  if (await fs.pathExists(managed)) return managed
  try {
    await execa('pandoc', ['--version'], { timeout: 5000, windowsHide: true })
    return 'pandoc'
  } catch {
    throw new Error('Chưa tìm thấy Pandoc. Hãy cài Pandoc và mở lại Slidev Studio để biên dịch BK_style2_md.')
  }
}

export function pandocArgs(input: string, layout: string, output: string): string[] {
  return [
    '--sandbox',
    '--from=markdown+raw_tex+smart-auto_identifiers',
    '--to=latex',
    '--top-level-division=section',
    '--syntax-highlighting=none',
    '--wrap=none',
    '--natbib',
    '--template', layout,
    '--output', output,
    input
  ]
}
