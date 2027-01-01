import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash } from 'node:crypto'
import { canonicalPath } from '../utils/path'
import type { TexInstallation } from '../../shared/reports'

const flags = { pdflatex: '-pdf', xelatex: '-xelatex', lualatex: '-lualatex' }
export type SystemEngine = keyof typeof flags
export function isSystemEngine(value: unknown): value is SystemEngine {
  return typeof value === 'string' && Object.hasOwn(flags, value)
}
function executable(dir: string, name: string) {
  const file = path.join(dir, process.platform === 'win32' ? name + '.exe' : name)
  try {
    fs.accessSync(file, fs.constants.X_OK)
    if (fs.statSync(file).isFile()) return file
  } catch {
    // Optional TeX installation.
  }
}

function children(dir: string) {
  try {
    return fs.readdirSync(dir)
  } catch {
    return []
  }
}

function pathDirs() {
  return (process.env.PATH || '').split(path.delimiter).filter((dir) => path.isAbsolute(dir))
}

function installationDirs() {
  const bins = pathDirs()
  if (process.platform === 'darwin') bins.push('/Library/TeX/texbin')
  const base = process.platform === 'win32' ? path.join(path.parse(os.homedir()).root, 'texlive') : '/usr/local/texlive'
  const arch =
    ({ x64: 'x86_64', arm64: 'aarch64', ia32: 'i386', arm: 'armhf' } as Record<string, string>)[process.arch] ||
    process.arch
  const platforms =
    process.platform === 'win32'
      ? ['windows', 'win32']
      : process.platform === 'darwin'
        ? ['universal-darwin', process.arch === 'arm64' ? 'arm64-darwin' : 'x86_64-darwin']
        : [arch + '-linux', arch + '-linuxmusl']
  for (const root of [base, path.join(os.homedir(), 'texlive')]) {
    for (const year of children(root)
      .filter((x) => /^\d{4}$/.test(x))
      .sort()
      .reverse()) {
      const bin = path.join(root, year, 'bin')
      for (const platform of children(bin)) if (platforms.includes(platform)) bins.push(path.join(bin, platform))
    }
  }
  return bins
}

// Renderer preferences contain an opaque ID, never a path or a command.
export function texLive(selected?: string) {
  const bins = installationDirs()
  const found = new Map<string, TexInstallation & { dir: string; binary: string }>()
  for (const candidate of bins) {
    if (!executable(candidate, 'latexmk')) continue
    const dir = canonicalPath(candidate)
    const binary = executable(dir, 'latexmk')
    if (!binary) continue
    const id = createHash('sha256').update(dir).digest('hex')
    if (found.has(id)) continue
    const engines = Object.keys(flags)
      .filter(isSystemEngine)
      .filter((name) => executable(dir, name))
    if (!engines.length) continue
    const year = dir.match(/[/\\](\d{4})[/\\]bin[/\\]/)?.[1]
    const label = year ? 'TeX Live ' + year : 'TeX · ' + dir
    found.set(id, { id, label, engines, dir, binary })
  }
  const installations = Array.from(found.values(), ({ id, label, engines, dir }) => ({
    id,
    engines,
    label: [...found.values()].some((other) => other.id !== id && other.label === label) ? label + ' · ' + dir : label
  }))
  const chosen = found.get(selected ?? installations[0]?.id)
  const envPath = chosen ? [...new Set([chosen.dir, ...pathDirs()])].join(path.delimiter) : ''
  return {
    installations,
    binary: chosen?.binary,
    engines: chosen?.engines ?? [],
    envPath,
    label: installations.find((item) => item.id === chosen?.id)?.label,
    id: chosen?.id
  }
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
export function latexmkCommand(engine: SystemEngine, temp: string, input: string, selected?: string) {
  const { binary, engines, envPath, id, label } = texLive(selected)
  if (!binary || !engines.includes(engine)) throw new Error('Chưa có latexmk và engine đã chọn trong TeX Live.')
  return {
    binary,
    id,
    label,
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
