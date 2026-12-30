import fs from 'node:fs'
import path from 'node:path'
import type { LatexEngine } from '../../shared/reports'

const flags = { pdflatex: '-pdf', xelatex: '-xelatex', lualatex: '-lualatex' }
export type SystemEngine = keyof typeof flags
export function isSystemEngine(value: unknown): value is SystemEngine {
  return typeof value === 'string' && Object.hasOwn(flags, value)
}
export function texLive() {
  const bins = (process.env.PATH || '').split(path.delimiter).filter((dir) => path.isAbsolute(dir))
  if (process.platform === 'darwin') bins.push('/Library/TeX/texbin')
  function find(name: string) {
    for (const dir of bins) {
      const file = path.join(dir, process.platform === 'win32' ? name + '.exe' : name)
      try {
        fs.accessSync(file, fs.constants.X_OK)
        if (fs.statSync(file).isFile()) return file
      } catch {
        /* optional system tool */
      }
    }
  }
  const binary = find('latexmk')
  const engines: LatexEngine[] = binary
    ? Object.keys(flags)
        .filter(isSystemEngine)
        .filter((name) => find(name))
    : []
  return { binary, engines, envPath: bins.join(path.delimiter) }
}
// latexmk writes \include'd aux files under -outdir but does not create their subfolders.
export async function mirrorSourceDirs(root: string, out: string) {
  const queue = ['']
  for (let i = 0; i < queue.length && queue.length <= 500; i++) {
    const entries = await fs.promises.readdir(path.join(root, queue[i]), { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules') continue
      const relative = path.join(queue[i], entry.name)
      queue.push(relative)
      await fs.promises.mkdir(path.join(out, relative), { recursive: true })
    }
  }
}
export function latexmkCommand(engine: SystemEngine, temp: string, input: string) {
  const { binary, engines, envPath } = texLive()
  if (!binary || !engines.includes(engine)) throw new Error('Chưa có latexmk và engine đã chọn trong TeX Live.')
  return {
    binary,
    envPath,
    args: [
      '-norc',
      flags[engine],
      '-no-shell-escape',
      '-synctex=1',
      '-file-line-error',
      '-interaction=nonstopmode',
      '-halt-on-error',
      '-outdir=' + temp,
      input
    ]
  }
}
