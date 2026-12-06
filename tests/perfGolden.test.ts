// Golden tests that pin the exact output of locateSource and checkSlideMarkdown
// so performance refactors cannot change behavior. Snapshots were recorded from
// the implementation before the optimization pass.
import { describe, expect, it } from 'vitest'
import { locateSource } from '../src/lib/sourceLocator'
import { checkSlideMarkdown } from '../src/lib/markdownGuard'
import { parseSlideIndex } from '../src/lib/slideIndex'
import type { SourceClickPayload } from '../shared/preview-bridge'

const entry = '/deck/slides.md'

function buildDeck(count: number): string {
  const slides = ['---\ntheme: seriph\ntitle: Bài giảng Học sâu\ndrawings:\n  persist: false\n---\n\n# Bài giảng Học sâu\n']
  for (let i = 1; i < count; i++) {
    const fm = i % 4 === 0 ? `---\nlayout: two-cols\nclass: px-4\n---\n` : '---\n'
    slides.push(
      fm +
        `\n# Chương ${i}: Mạng nơ-ron tích chập\n\n` +
        `- Gradient descent cập nhật **trọng số** theo hướng âm ${i}\n` +
        `- Hàm mất mát [cross-entropy](https://x.y/${i}) đo khoảng cách\n` +
        `> Trích dẫn: Đường đi của dữ liệu\n` +
        `1. Bước một: Đồng bộ \`code\` và ~~cũ~~ mới\n\n` +
        (i % 3 === 0
          ? '```python\nimport torch\nmodel = torch.nn.Linear(128, 10)\nloss.backward()\n```\n\n~~~mermaid\ngraph TD\n~~~\n\n'
          : '') +
        (i % 5 === 0 ? '<script setup>\nconst n = ref(0) // Gradient descent\n</script>\n\n<STYLE>\nh1 { color: red }\n</style >\n\n' : '') +
        (i % 7 === 0 ? '<!--\nGhi chú: Gradient descent trong comment\n-->\n' : '') +
        `| Lớp | Tham số |\n|---|---|\n| Conv | ${i * 64} |\n\n<Card title="x">Hàm mất mát</Card>\n`
    )
  }
  return slides.join('\n')
}

const edgeDecks: Record<string, string> = {
  bench: buildDeck(40),
  crlf: buildDeck(8).replace(/\n/g, '\r\n'),
  // comment opened in slide 1 and closed in slide 2 (crosses the separator)
  crossComment: '# A\nGradient descent\n<!-- mở\n---\n# B\nGradient descent\n-->\nGradient descent sau\n---\n# C\nGradient descent',
  // script opened at the last line of slide 1, closing in slide 2
  crossScript: '# A\nHàm mất mát\n<script>\n---\nconst x = "Hàm mất mát"\n</script>\nHàm mất mát thật\n---\n# C\nHàm mất mát',
  // hidden block that starts after the slide range and is never closed
  hiddenAfter: '# A\nĐường đi\n---\n# B\nĐường đi\n<!-- never closed\nĐường đi',
  unicode: '# Ｆｕｌｌ width ＡＢＣ\nKelvin K và İstanbul ΣΟΦΟΣ\né é nbsp\ttab đĐ\n😀 emoji 😀 Gradient\n---\n# İ\nİstanbul ıi'
}

function payloadsFor(lines: string[], from: number, to: number, slideNo: number): SourceClickPayload[] {
  const out: SourceClickPayload[] = []
  const base = { slideNo, occurrenceIndex: 0, context: '' }
  for (let i = from; i < Math.min(to, from + 30); i++) {
    const raw = lines[i].replace(/\r$/, '')
    const plain = raw.replace(/^[#>\-*\d.)\s|]+/, '').replace(/[*`~[\]]/g, '').trim()
    if (!plain) continue
    const words = plain.split(/\s+/)
    const phrase = words.slice(0, 3).join(' ')
    out.push({ ...base, kind: 'text', clickedText: phrase, context: plain })
    out.push({ ...base, kind: 'heading', clickedText: words.slice(-2).join(' '), context: '', occurrenceIndex: 1 })
    out.push({ ...base, kind: 'list', clickedText: phrase.toUpperCase(), context: plain, occurrenceIndex: 3 })
  }
  out.push({ ...base, kind: 'text', clickedText: 'Gradient descent', context: 'Gradient descent cập nhật trọng số' })
  out.push({ ...base, kind: 'text', clickedText: 'Gradient descent', context: 'comment', occurrenceIndex: 1 })
  out.push({ ...base, kind: 'text', clickedText: 'không tồn tại', context: 'Hàm mất mát cross entropy đo khoảng cách' })
  out.push({ ...base, kind: 'text', clickedText: '', context: 'Đường đi của dữ liệu' })
  out.push({ ...base, kind: 'text', clickedText: 'Istanbul', context: 'Kelvin và Istanbul' })
  out.push({ ...base, kind: 'image', clickedText: 'zzz', context: 'qqq' })
  out.push({ ...base, kind: 'code', clickedText: 'loss.backward()', context: '', codeLang: 'python', codeText: 'import torch', codeLineText: 'loss.backward()', codeLine: 1 })
  out.push({ ...base, kind: 'code', clickedText: 'model', context: '', codeText: 'import torch\nmodel', codeLine: 9 })
  out.push({ ...base, kind: 'code', clickedText: 'x', context: '', codeLang: 'ts', codeBlockIndex: 1, codeLine: 0 })
  out.push({ ...base, kind: 'code', clickedText: 'graph TD', context: '', codeBlockIndex: 0 })
  return out
}

function fmt(value: unknown): string {
  return JSON.stringify(value)
}

describe('perf golden: locateSource', () => {
  for (const [name, markdown] of Object.entries(edgeDecks)) {
    it(`matches the recorded output for deck "${name}"`, () => {
      const lines = markdown.replace(/\r\n/g, '\n').split('\n')
      const slides = parseSlideIndex(markdown, entry)
      const results: string[] = []
      for (const slide of [...slides, undefined]) {
        const from = (slide?.contentStartLine ?? 1) - 1
        const to = slide?.endLine ?? lines.length
        for (const payload of payloadsFor(lines, from, to, slide?.no ?? 1)) {
          results.push(`${slide?.no ?? '-'} ${payload.kind} ${fmt(payload.clickedText)} -> ${fmt(locateSource(payload, slide, markdown, entry))}`)
        }
      }
      expect(results.join('\n')).toMatchSnapshot()
    })
  }
})

describe('perf golden: checkSlideMarkdown', () => {
  for (const [name, markdown] of Object.entries(edgeDecks)) {
    it(`matches the recorded output for every single-line deletion of deck "${name}"`, () => {
      const lines = markdown.split('\n')
      const results = [fmt(checkSlideMarkdown(markdown))]
      for (let i = 0; i < lines.length; i++) {
        const mutated = [...lines.slice(0, i), ...lines.slice(i + 1)].join('\n')
        const result = checkSlideMarkdown(mutated)
        if (!result.ok) results.push(`${i}: ${fmt(result)}`)
      }
      expect(results.join('\n')).toMatchSnapshot()
    })
  }

  it.each([
    ['bad yaml', '---\ntitle: a\n  bad: : x\n---\n# A'],
    ['bad yaml in later slide', '# A\n---\nlayout: x\nfoo: [1, 2\n---\n# B'],
    ['same bad block twice', '---\nk: [\n---\n# A\n---\nk: [\n---\n# B'],
    ['unclosed fence', '# A\n```ts\ncode'],
    ['unclosed tilde fence', '# A\n~~~~\n```\n~~~'],
    ['unclosed math', '# A\n$$\nx\n'],
    ['unclosed component', '# A\n<Card>\n<Inner/>\n`<Fake>`'],
    ['unclosed frontmatter', '# A\n---\nlayout: center\nclass: x'],
    ['crlf', '---\r\ntitle: a\r\n---\r\n# A\r\n```\r\n']
  ])('%s', (_name, markdown) => {
    // Called twice so any cache must return the same answer on a hit.
    const first = checkSlideMarkdown(markdown)
    expect(checkSlideMarkdown(markdown)).toEqual(first)
    expect(first).toMatchSnapshot()
  })

  it('reports the error line of a cached YAML block relative to where it appears', () => {
    const block = 'layout: x\nfoo: [1, 2'
    const early = checkSlideMarkdown(`# A\n---\n${block}\n---\n# B`)
    const late = checkSlideMarkdown(`# A\n\n\n\n---\n${block}\n---\n# B`)
    expect(early.ok).toBe(false)
    expect(late.ok).toBe(false)
    if (!early.ok && !late.ok) expect(late.line - early.line).toBe(3)
  })
})
