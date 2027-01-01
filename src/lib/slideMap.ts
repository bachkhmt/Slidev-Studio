// Slidev replaces each src slide with the imported file's slides. `src` paths
// are relative to the containing Markdown file; #2,5-7 selects imported slides.
// Verified against https://sli.dev/features/importing-slides.html (v53).
import { parseSlideIndex, type SlideSourceRange } from './slideIndex'
export interface ResolvedSlide extends SlideSourceRange {
  importedFrom?: { file: string; line: number }
  missing?: boolean
}
export function normalizeFile(file: string): string {
  const value = file.replace(/\\/g, '/')
  const prefix = value.match(/^[a-z]:/i)?.[0] || (value.startsWith('/') ? '/' : '')
  const parts: string[] = []
  for (const part of value.slice(prefix.length).split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (parts.length && parts.at(-1) !== '..') parts.pop()
      else if (!prefix) parts.push(part)
    } else parts.push(part)
  }
  return prefix === '/' ? `/${parts.join('/')}` : `${prefix}${prefix ? '/' : ''}${parts.join('/')}`
}
export function isInsideRoot(root: string, candidate: string): boolean {
  let r = normalizeFile(root).replace(/\/$/, ''),
    c = normalizeFile(candidate)
  if (/^[a-z]:/i.test(r)) {
    r = r.toLowerCase()
    c = c.toLowerCase()
  }
  return c === r || c.startsWith(`${r}/`)
}
export async function buildSlideMap(
  entryFile: string,
  readFile: (file: string) => Promise<string>,
  opts: { maxDepth?: number } = {}
): Promise<ResolvedSlide[]> {
  const root = normalizeFile(entryFile)
  const projectRoot = root.slice(0, root.lastIndexOf('/'))
  const expand = async (file: string, chain: Set<string>, depth: number): Promise<ResolvedSlide[]> => {
    const placeholder = (): ResolvedSlide[] => [
      { no: 1, file, startLine: 1, contentStartLine: 1, endLine: 1, missing: true }
    ]
    if (!isInsideRoot(projectRoot, file))
      return [{ no: 1, file: root, startLine: 1, contentStartLine: 1, endLine: 1, missing: true }]
    if (chain.has(file) || depth > (opts.maxDepth ?? 8)) return placeholder()
    let text: string
    try {
      text = await readFile(file)
    } catch {
      return placeholder()
    }
    const nextChain = new Set([...chain, file])
    const result: ResolvedSlide[] = []
    const resolveSrc = (containingFile: string, reference: string): string => {
      if (!reference) return containingFile
      if (reference.startsWith('/')) return normalizeFile(`${projectRoot}${reference}`)
      if (/^[a-z]:\//i.test(reference) || /^[a-z]+:\/\//i.test(reference)) return reference
      const parent = containingFile.slice(0, containingFile.lastIndexOf('/') + 1)
      return normalizeFile(`${parent}${reference}`)
    }
    for (const slide of parseSlideIndex(text, file, resolveSrc)) {
      if (!slide.src) result.push(slide)
      else {
        const [sourceFile, selection] = slide.src.split('#')
        let imported = await expand(normalizeFile(sourceFile), nextChain, depth + 1)
        if (selection) {
          const numbers = selection.split(',').flatMap((part) => {
            const [start, end = start] = part.split('-').map(Number)
            if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > 100000)
              return []
            return Array.from({ length: end - start + 1 }, (_, i) => start + i)
          })
          imported = numbers.map((no) => imported[no - 1]).filter(Boolean)
        }
        result.push(...imported.map((item) => ({ ...item, importedFrom: { file, line: slide.startLine } })))
      }
    }
    return result
  }
  return (await expand(root, new Set(), 0)).map((slide, i) => ({ ...slide, no: i + 1 }))
}
export function findSlidesForLocation(map: ResolvedSlide[], file: string, line: number): ResolvedSlide[] {
  const normalized = normalizeFile(file)
  return map.filter(
    (slide) => normalizeFile(slide.file) === normalized && line >= slide.contentStartLine && line <= slide.endLine
  )
}
export class SlideMapCache {
  private entries = new Map<string, { expires: number; promise: Promise<ResolvedSlide[]>; dependencies: Set<string> }>()
  constructor(
    private readFile: (p: string) => Promise<string>,
    private ttlMs = 1500
  ) {}
  get(entryFile: string): Promise<ResolvedSlide[]> {
    const key = normalizeFile(entryFile),
      cached = this.entries.get(key)
    if (cached && cached.expires > Date.now()) return cached.promise
    const dependencies = new Set<string>()
    const promise = buildSlideMap(key, (file) => {
      dependencies.add(file)
      return this.readFile(file)
    })
    this.entries.set(key, { expires: Date.now() + this.ttlMs, promise, dependencies })
    return promise
  }
  invalidate(file?: string): void {
    for (const [key, value] of this.entries)
      if (!file || value.dependencies.has(normalizeFile(file))) this.entries.delete(key)
  }
}
