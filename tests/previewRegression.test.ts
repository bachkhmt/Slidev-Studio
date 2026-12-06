import { describe, expect, it } from 'vitest'
import { foldText, countNonOverlapping } from '../shared/preview/textNormalize'
import { locateSource } from '../src/lib/sourceLocator'
import { validateSourceClickPayload } from '../shared/preview-bridge'
import { sanitizeRoutes } from '../shared/preview/routes'
const payload = { slideNo: 1, clickedText: 'là', context: 'Đó là kết quả', occurrenceIndex: 2, kind: 'text' as const }
describe('preview source regressions', () => {
  it('shares accent folding across DOM and Markdown including Vietnamese đ', () => {
    const text = '# Tổng quan\n- Cái này la gì\n- Đây là ví dụ\n- Đó là kết quả'
    const before = ['Tổng quan', 'Cái này la gì', 'Đây là ví dụ'].reduce(
      (n, line) => n + countNonOverlapping(foldText(line), foldText('là')),
      0
    )
    expect(locateSource({ ...payload, occurrenceIndex: before }, undefined, text, 'slides.md').line).toBe(4)
    expect(foldText('ĐƯỜNG đi')).toBe('duong di')
  })
  it('uses context with fuzzy confidence when occurrence exceeds matches', () => {
    expect(
      locateSource({ ...payload, occurrenceIndex: 99 }, undefined, '# là\nĐó là kết quả', 'slides.md')
    ).toMatchObject({ line: 2, confidence: 'fuzzy' })
  })
  it('ignores hidden script, style and multiline HTML comments', () => {
    const text = '<script setup>\nconst x = "là"\n</script>\n<!-- là\nlà -->\n<style>là</style>\nĐó là kết quả'
    expect(locateSource({ ...payload, occurrenceIndex: 0 }, undefined, text, 'slides.md').line).toBe(7)
  })
  it('matches code by content past Mermaid fences and preserves fuzzy fallback', () => {
    const text = '```mermaid\nA-->B\n```\n```ts {1,3|5} [app.ts]\nconst a = 1\nconsole.log(a)\n```'
    expect(
      locateSource(
        { ...payload, kind: 'code', codeLang: 'ts', codeLineText: 'console.log(a)', codeBlockIndex: 0, codeLine: 1 },
        undefined,
        text,
        'slides.md'
      )
    ).toMatchObject({ line: 6, confidence: 'exact' })
    expect(locateSource({ ...payload, kind: 'code', codeBlockIndex: 0 }, undefined, text, 'slides.md')).toMatchObject({
      line: 5,
      confidence: 'fuzzy'
    })
  })
  it('bounds and validates messages from guest project code', () => {
    expect(validateSourceClickPayload(null)).toBeNull()
    expect(validateSourceClickPayload({ ...payload, slideNo: 1.5 })).toBeNull()
    expect(validateSourceClickPayload({ ...payload, kind: 'fake' })).toBeNull()
    expect(validateSourceClickPayload({ ...payload, slideMeta: { filepath: 'a\0b' } })).toBeNull()
    expect(validateSourceClickPayload({ ...payload, clickedText: 'x'.repeat(1000) })?.clickedText).toHaveLength(100)
  })
  it('bounds and deduplicates route metadata from the main world', () => {
    expect(sanitizeRoutes(null)).toBeNull()
    expect(sanitizeRoutes([{ no: -1 }, { no: '3', start: '5', filepath: '/p.md' }, { no: 3 }, 'x'])).toEqual({
      total: 3,
      routes: [{ no: 3, start: 5, filepath: '/p.md' }]
    })
    expect(sanitizeRoutes(Array.from({ length: 6000 }, (_, i) => ({ no: i + 1 })))?.routes).toHaveLength(5000)
  })
})
