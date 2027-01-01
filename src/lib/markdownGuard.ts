import { parseDocument } from 'yaml'

export type MarkdownGuardResult = { ok: true } | { ok: false; line: number; reason: string }

// Frontmatter YAML validation results keyed by the block text. Between two saves
// most blocks are unchanged, so re-parsing them is wasted work. The value is the
// 0-based error line inside the block, or -1 when the block is valid.
const YAML_CACHE_LIMIT = 1024
const yamlCache = new Map<string, number>()

function yamlErrorLine(source: string): number {
  const cached = yamlCache.get(source)
  if (cached !== undefined) {
    yamlCache.delete(source)
    yamlCache.set(source, cached)
    return cached
  }
  const parsed = parseDocument(source)
  let result = -1
  if (parsed.errors.length) {
    const error = parsed.errors[0] as Error & { linePos?: Array<{ line: number }> }
    result = Math.max(0, (error.linePos?.[0]?.line || 1) - 1)
  }
  yamlCache.set(source, result)
  if (yamlCache.size > YAML_CACHE_LIMIT) yamlCache.delete(yamlCache.keys().next().value!)
  return result
}

function startsAsFrontmatter(block: string[]): boolean {
  if (!block.length) return false
  // In Slidev, a blank line immediately after `---` always starts slide body, never frontmatter.
  if (!block[0].trim()) return false
  // Look at the first non-comment line; it must be a YAML key (not a Markdown heading, URL, or prose).
  for (const line of block) {
    const trimmed = line.trim()
    if (!trimmed) return false
    if (/^#{1,6}\s/.test(trimmed)) return false
    if (trimmed.startsWith('#')) continue
    return /^[A-Za-z_][\w.-]*\s*:(?:\s|$)/.test(trimmed)
  }
  return false
}

function isStrictFrontmatterBlock(block: string[]): boolean {
  if (!startsAsFrontmatter(block)) return false
  let sawKey = false
  for (const line of block) {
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

export function checkSlideMarkdown(text: string): MarkdownGuardResult {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  let fence: { marker: string; length: number; line: number } | null = null
  const separators: number[] = []
  const codeMask: boolean[] = []
  // One pass builds the code mask and separator list outside code fences.
  for (let i = 0; i < lines.length; i++) {
    codeMask[i] = Boolean(fence)
    const line = lines[i]
    const match = line.match(/^\s{0,3}(`{3,}|~{3,})/)
    if (match) {
      const marker = match[1][0]
      if (!fence) fence = { marker, length: match[1].length, line: i + 1 }
      else if (marker === fence.marker && match[1].length >= fence.length) fence = null
      continue
    }
    if (!fence && /^\s*---\s*$/.test(line)) separators.push(i)
  }
  if (fence) return { ok: false, line: fence.line, reason: 'Code fence chưa được đóng' }

  // Walk separators following Slidev's grammar:
  // - Headmatter starts at line 0 if separators[0] === 0.
  // - Each subsequent `---` starts a new slide; only if the immediately following block
  //   begins with a YAML frontmatter key (no leading blank line) does it open per-slide
  //   frontmatter, and the matching closing `---` is consumed so slide bodies are never parsed as YAML.
  let sIdx = 0
  if (separators[0] === 0) {
    if (separators.length === 1) {
      const trailing = lines.slice(1)
      if (isStrictFrontmatterBlock(trailing)) {
        return { ok: false, line: 1, reason: 'Frontmatter chưa được đóng bằng ---' }
      }
      sIdx = 1
    } else {
      const end = separators[1]
      const block = lines.slice(1, end)
      if (block.some((line) => line.trim())) {
        const errorLine = yamlErrorLine(block.join('\n'))
        if (errorLine >= 0) return { ok: false, line: 2 + errorLine, reason: 'YAML trong frontmatter chưa hợp lệ' }
      }
      sIdx = 2
    }
  }

  while (sIdx < separators.length) {
    const start = separators[sIdx]
    const nextSep = separators[sIdx + 1]
    const block = lines.slice(start + 1, nextSep ?? lines.length)
    if (nextSep !== undefined && startsAsFrontmatter(block)) {
      const errorLine = yamlErrorLine(block.join('\n'))
      if (errorLine >= 0) return { ok: false, line: start + 2 + errorLine, reason: 'YAML trong frontmatter chưa hợp lệ' }
      sIdx += 2
    } else if (nextSep === undefined && isStrictFrontmatterBlock(block)) {
      return { ok: false, line: start + 1, reason: 'Frontmatter chưa được đóng bằng ---' }
    } else {
      sIdx += 1
    }
  }

  let mathLine: number | undefined
  lines.forEach((line, index) => {
    if (!codeMask[index] && line.trim() === '$$') mathLine = mathLine === undefined ? index + 1 : undefined
  })
  if (mathLine !== undefined) return { ok: false, line: mathLine, reason: 'Khối công thức $$ chưa được đóng' }

  const componentStack: Array<{ name: string; line: number }> = []
  for (let index = 0; index < lines.length; index++) {
    // Removing inline code only deletes characters, so a line without '<' can never match a tag.
    if (codeMask[index] || !lines[index].includes('<')) continue
    const withoutInlineCode = lines[index].replace(/(`+)[^`]*?\1/g, '')
    const tagPattern = /<\/?([A-Z][A-Za-z0-9]*)\b[^>]*>/g
    for (const match of withoutInlineCode.matchAll(tagPattern)) {
      const tag = match[0]
      const name = match[1]
      if (tag.startsWith('</')) {
        const top = componentStack.at(-1)
        if (top?.name === name) componentStack.pop()
      } else if (!/\/\s*>$/.test(tag)) componentStack.push({ name, line: index + 1 })
    }
  }
  if (componentStack.length) {
    const unclosed = componentStack.at(-1)!
    return { ok: false, line: unclosed.line, reason: `Thẻ <${unclosed.name}> chưa được đóng` }
  }
  return { ok: true }
}
