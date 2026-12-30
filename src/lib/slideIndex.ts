export interface SlideSourceRange {
  no: number
  startLine: number
  contentStartLine: number
  contentEndLine?: number
  endLine: number
  file: string
  src?: string
}

function fenceState(line: string, current: string | null): string | null {
  const match = line.match(/^\s{0,3}(`{3,}|~{3,})/)
  if (!match) return current
  const marker = match[1][0]
  if (!current) return match[1]
  return marker === current[0] && match[1].length >= current.length ? null : current
}

function isSeparator(line: string): boolean {
  return /^\s*---\s*$/.test(line)
}

function looksLikeFrontmatter(lines: string[]): boolean {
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

function resolveSibling(entryFile: string, reference: string): string {
  if (!reference || reference.startsWith('/') || /^[a-z]:\//i.test(reference) || /^[a-z]+:\/\//i.test(reference))
    return reference || entryFile
  const normalized = entryFile.replace(/\\/g, '/')
  const parent = normalized.slice(0, normalized.lastIndexOf('/') + 1)
  const combined = `${parent}${reference}`
  const drive = combined.match(/^([a-z]:)\//i)?.[1] || ''
  const parts = (drive ? combined.slice(drive.length + 1) : combined).split('/')
  const output: string[] = []
  for (const part of parts) {
    if (!part || part === '.') continue
    if (part === '..') output.pop()
    else output.push(part)
  }
  return `${drive ? `${drive}/` : combined.startsWith('/') ? '/' : ''}${output.join('/')}`
}

export function parseSlideIndex(
  markdown: string,
  entryFile: string,
  resolveSource = resolveSibling,
  includeFrontmatter = false
): SlideSourceRange[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const separators: number[] = []
  let fence: string | null = null
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]
    if (!fence && isSeparator(line)) separators.push(index)
    fence = fenceState(line, fence)
  }

  const srcOf = (from: number, to: number) => {
    const block = lines.slice(from, to).join('\n')
    const quoted = block.match(/^\s*src\s*:\s*(?:"([^"\r\n]+)"|'([^'\r\n]+)')/m)
    if (quoted) return (quoted[1] ?? quoted[2])?.trim()
    return block.match(/^\s*src\s*:\s*([^\s]+)/m)?.[1]
  }
  const ranges: SlideSourceRange[] = []
  let start = 0,
    body = 0,
    replaceFrom: number | undefined,
    cursor = 0,
    src: string | undefined
  if (separators[0] === 0 && separators.length > 1) {
    src = srcOf(1, separators[1])
    body = separators[1] + 1
    start = body
    cursor = 2
  }
  const push = (end: number) => {
    const resolved = src ? resolveSource(entryFile, src) : undefined
    ranges.push({
      no: ranges.length + 1,
      startLine: start + 1,
      contentStartLine: (includeFrontmatter ? (replaceFrom ?? body) : body) + 1,
      endLine: Math.max(body + 1, end),
      file: resolved || entryFile,
      ...(includeFrontmatter ? { contentEndLine: end } : {}),
      ...(resolved ? { src: resolved } : {})
    })
  }
  while (cursor < separators.length) {
    const boundary = separators[cursor]
    push(boundary)
    start = boundary + 1
    body = start
    replaceFrom = undefined
    src = undefined
    const close = separators[cursor + 1]
    if (close !== undefined && looksLikeFrontmatter(lines.slice(start, close))) {
      src = srcOf(start, close)
      body = close + 1
      replaceFrom = start
      start = body
      cursor++
    }
    cursor++
  }
  if (src || start < lines.length || !ranges.length) push(lines.length)
  return ranges
}

export function resolveSlideFile(entryFile: string, projectPath: string, file: string): string {
  const value = file.replace(/\\/g, '/')
  if (value.startsWith('/') || /^[a-z]:\//i.test(value)) return value
  const base =
    value.startsWith('./') || value.startsWith('../')
      ? entryFile.slice(0, entryFile.lastIndexOf('/') + 1)
      : `${projectPath.replace(/\\/g, '/')}/`
  const combined = `${base}${value}`
  const drive = combined.match(/^([a-z]:)\//i)?.[1] || ''
  const parts = (drive ? combined.slice(drive.length + 1) : combined).split('/')
  const output: string[] = []
  for (const part of parts) {
    if (!part || part === '.') continue
    if (part === '..') output.pop()
    else output.push(part)
  }
  return `${drive ? `${drive}/` : combined.startsWith('/') ? '/' : ''}${output.join('/')}`
}
