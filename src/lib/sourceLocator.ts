import { foldText } from '../../shared/preview/textNormalize'
import type { SourceClickPayload } from '../../shared/preview-bridge'
import type { SlideSourceRange } from './slideIndex'

export interface SourceLocation {
  file: string
  line: number
  column: number
  length: number
  confidence: 'exact' | 'fuzzy' | 'slide'
}

function normalizeText(value: string): string {
  return foldText(value)
}

interface NormalizedLine {
  text: string
  columns: number[]
}

function normalizeMarkdownLine(input: string): NormalizedLine {
  let start = 0
  let line = input
  const prefix = line.match(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/)
  if (prefix) {
    start = prefix[0].length
    line = line.slice(start)
  }
  let output = ''
  const columns: number[] = []
  let index = 0
  while (index < line.length) {
    const rest = line.slice(index)
    const link = rest.match(/^!?\[([^\]]*)\]\([^)]*\)/)
    if (link) {
      const labelOffset = link[0].indexOf('[') + 1
      for (let i = 0; i < link[1].length; i++) {
        output += link[1][i]
        columns.push(start + index + labelOffset + i)
      }
      index += link[0].length
      continue
    }
    const html = rest.match(/^<[^>]*>/)
    if (html) {
      index += html[0].length
      continue
    }
    if (/^(?:\*\*|__|~~|`|\*|_|\$)/.test(rest)) {
      index += rest.startsWith('**') || rest.startsWith('__') || rest.startsWith('~~') ? 2 : 1
      continue
    }
    output += line[index]
    columns.push(start + index)
    index++
  }
  let normalized = ''
  const mapped: number[] = []
  for (let sourceIndex = 0; sourceIndex < output.length; sourceIndex++) {
    const character = output[sourceIndex]
    if (/\s/.test(character)) {
      if (normalized && !normalized.endsWith(' ')) {
        normalized += ' '
        mapped.push(columns[sourceIndex] ?? 0)
      }
      continue
    }
    // ASCII fast path: for a single non-whitespace ASCII character foldText is
    // just toLowerCase (NFD, accent stripping and đ folding cannot apply).
    const transformed = character.charCodeAt(0) < 0x80 ? character.toLowerCase() : normalizeText(character)
    for (let index = 0; index < transformed.length; index++) {
      normalized += transformed[index]
      mapped.push(columns[sourceIndex] ?? 0)
    }
  }
  if (normalized.endsWith(' ')) {
    normalized = normalized.slice(0, -1)
    mapped.pop()
  }
  return { text: normalized, columns: mapped }
}

function fenceLocations(lines: string[]): Array<{ open: number; close: number }> {
  const result: Array<{ open: number; close: number }> = []
  let active: { open: number; marker: string; size: number } | null = null
  lines.forEach((line, index) => {
    const match = line.match(/^\s{0,3}(`{3,}|~{3,})/)
    if (!match) return
    if (!active) active = { open: index, marker: match[1][0], size: match[1].length }
    else if (match[1][0] === active.marker && match[1].length >= active.size) {
      result.push({ open: active.open, close: index })
      active = null
    }
  })
  return result
}

function scoreTokens(normalized: string): Set<string> {
  return new Set(normalized.split(/[^\p{L}\p{N}]+/u).filter((token) => token.length > 2))
}

// Builds a line scorer for one click: the context tokens and the clicked phrase
// are normalized once instead of once per scored line.
function fuzzyScorer(context: string, clicked: string): (line: string) => number {
  const contextTokens = scoreTokens(normalizeText(context))
  const phrase = normalizeText(clicked)
  return (line) => {
    const normalizedLine = normalizeText(line)
    const lineTokens = scoreTokens(normalizedLine)
    const union = new Set([...contextTokens, ...lineTokens])
    const intersection = [...contextTokens].filter((token) => lineTokens.has(token)).length
    const jaccard = union.size ? intersection / union.size : 0
    return jaccard + (phrase && normalizedLine.includes(phrase) ? 0.6 : 0)
  }
}

const CODE_LANG_ALIASES: Record<string, string> = {
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  py: 'python',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  yml: 'yaml',
  md: 'markdown'
}

function normalizeCodeLang(raw: string | undefined): string {
  if (!raw) return ''
  const base = raw
    .trim()
    .replace(/\{[^}]*\}.*$/, '')
    .split(/\s/)[0]
    .toLowerCase()
  return CODE_LANG_ALIASES[base] || base
}

function stripShikiMagic(line: string): string {
  return line.replace(/\s*(?:\/\/|#|<!--)\s*\[!code\s+[^\]]+\]\s*(?:-->)?\s*$/, '')
}

const HIDDEN_BLOCK_END: Record<string, RegExp> = { script: /<\/script\s*>/i, style: /<\/style\s*>/i }

export function locateSource(
  payload: SourceClickPayload,
  slide: SlideSourceRange | undefined,
  markdown: string,
  fallbackFile: string
): SourceLocation {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const file = slide?.file || fallbackFile
  const first = Math.max(1, slide?.contentStartLine || slide?.startLine || payload.slideMeta?.start || 1)
  const last = Math.min(lines.length, slide?.endLine || lines.length)
  const from = first - 1
  const to = Math.max(from, last)
  const clicked = normalizeText(payload.clickedText || '')

  const scoreLine = fuzzyScorer(payload.context || '', payload.clickedText || '')

  // `hidden` is only read inside [from, to), so the scan stops at `to`. It must
  // still start at line 0 because a block opened earlier carries over — while
  // ignoring tags/comments inside fenced code blocks.
  const hidden = new Set<number>()
  let hiddenBlock: string | null = null
  let scanFence: { marker: string; size: number } | null = null
  const scanEnd = Math.min(to, lines.length)
  for (let index = 0; index < scanEnd; index++) {
    const line = lines[index]
    if (!hiddenBlock) {
      const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})/)
      if (fenceMatch) {
        if (!scanFence) scanFence = { marker: fenceMatch[1][0], size: fenceMatch[1].length }
        else if (fenceMatch[1][0] === scanFence.marker && fenceMatch[1].length >= scanFence.size) scanFence = null
        continue
      }
      if (scanFence) continue
    }
    const opening = line.match(/<(script|style)\b|<!--/i)
    if (!hiddenBlock && opening) {
      const blockKind = opening[1]?.toLowerCase() || 'comment'
      if (blockKind === 'comment' && line.includes('-->')) {
        // Inline comment on a single line: only hide the line if nothing visible sits outside comments.
        if (!line.replace(/<!--[\s\S]*?-->/g, '').trim()) hidden.add(index)
        continue
      }
      hiddenBlock = blockKind
    }
    if (hiddenBlock) {
      hidden.add(index)
      if (hiddenBlock === 'comment' ? line.includes('-->') : HIDDEN_BLOCK_END[hiddenBlock].test(line))
        hiddenBlock = null
    }
  }
  if (payload.kind === 'code') {
    const fences = fenceLocations(lines.slice(from, to)).filter((f) => !hidden.has(from + f.open))
    const rawLanguage = (f: { open: number }) => lines[from + f.open].replace(/^\s*[`~]+\s*/, '').split(/\s/)[0]
    const language = (f: { open: number }) => normalizeCodeLang(rawLanguage(f))
    const wantedLang = normalizeCodeLang(payload.codeLang)
    const contentCache = new Map<number, string[]>()
    const content = (f: { open: number; close: number }) => {
      let folded = contentCache.get(f.open)
      if (!folded) {
        folded = lines.slice(from + f.open + 1, from + f.close).map((l) => foldText(stripShikiMagic(l)))
        contentCache.set(f.open, folded)
      }
      return folded
    }
    const codeLineFolded = payload.codeLineText ? foldText(payload.codeLineText) : ''
    let block = fences.find(
      (f) =>
        (!wantedLang || language(f) === wantedLang) &&
        !!payload.codeLineText &&
        content(f).includes(codeLineFolded)
    )
    if (!block && payload.codeText)
      block = fences.find(
        (f) =>
          (!wantedLang || language(f) === wantedLang) &&
          foldText(
            lines
              .slice(from + f.open + 1, from + f.close)
              .map(stripShikiMagic)
              .join('\n')
          ).startsWith(foldText(payload.codeText!))
      )
    const byContent = !!block
    block ||= fences.filter((f) => !/^(mermaid|plantuml|.*monaco|.*magic-move)/i.test(rawLanguage(f)))[
      payload.codeBlockIndex || 0
    ]
    if (block) {
      const firstLine = from + block.open + 1
      const lastLine = from + block.close - 1
      let target = Math.min(lastLine, firstLine + (payload.codeLine || 0))
      let matchedLine = false
      if (payload.codeLineText) {
        const candidates = content(block)
          .map((text, i) => ({ text, i }))
          .filter((v) => v.text === codeLineFolded)
        candidates.sort((a, b) => Math.abs(a.i - (payload.codeLine || 0)) - Math.abs(b.i - (payload.codeLine || 0)))
        if (candidates.length) {
          target = firstLine + candidates[0].i
          matchedLine = true
        }
      }
      return {
        file,
        line: target + 1,
        column: 1,
        length: 0,
        confidence:
          (byContent && matchedLine) ||
          (payload.codeLine !== undefined && !!clicked && foldText(lines[target] || '').includes(clicked))
            ? 'exact'
            : 'fuzzy'
      }
    }
  }

  if (clicked) {
    const matches: SourceLocation[] = []
    for (let lineNo = from; lineNo < to; lineNo++) {
      if (hidden.has(lineNo)) continue
      const normalized = normalizeMarkdownLine(lines[lineNo])
      let cursor = 0
      while ((cursor = normalized.text.indexOf(clicked, cursor)) !== -1) {
        matches.push({
          file,
          line: lineNo + 1,
          column: (normalized.columns[cursor] ?? 0) + 1,
          length: payload.clickedText.length,
          confidence: 'exact'
        })
        cursor += Math.max(1, clicked.length)
      }
    }
    if (matches.length) {
      const scores = matches.map((match) => scoreLine(lines[match.line - 1]))
      const bestIndex = scores.indexOf(Math.max(...scores))
      const requested = payload.occurrenceIndex || 0
      if (requested >= matches.length || (scores[bestIndex] >= 0.3 && scores[requested] < scores[bestIndex] * 0.5))
        return { ...matches[bestIndex], confidence: 'fuzzy' }
      return matches[requested]
    }
  }

  let best: { line: number; score: number; column: number } | null = null
  for (let lineNo = from; lineNo < to; lineNo++) {
    if (hidden.has(lineNo)) continue
    const score = scoreLine(lines[lineNo])
    if (!best || score > best.score) {
      const normalized = normalizeMarkdownLine(lines[lineNo])
      const phraseIndex = clicked ? normalized.text.indexOf(clicked) : -1
      best = {
        line: lineNo + 1,
        score,
        column: phraseIndex >= 0 ? (normalized.columns[phraseIndex] ?? phraseIndex) + 1 : 1
      }
    }
  }
  if (best && best.score >= 0.2)
    return { file, line: best.line, column: best.column, length: payload.clickedText.length, confidence: 'fuzzy' }
  return { file, line: Math.min(first, lines.length), column: 1, length: 0, confidence: 'slide' }
}
