import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import path from 'path'
import os from 'os'
import fs from 'fs-extra'
import { readPdf, type PdfLine, type PdfModel } from '../scripts/template-check/model'
import { comparePdfs } from '../scripts/template-check/compare'
import { CASES, LETTERS, REFERENCE_TEXT, WIDE_TEXT } from '../scripts/template-check/cases'
import { checkCases } from '../scripts/template-check/check'
import {
  contentsPages,
  coverInsideFrame,
  expectedText,
  insideMargins,
  overlappingText,
  strandedHeadings,
  unresolvedReferences
} from '../scripts/template-check/inspect'

let folder: string
let count = 0
beforeAll(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'template-check-'))
})
afterAll(() => fs.remove(folder))

type Font = 'R' | 'B' | 'I'
const text = (x: number, y: number, value: string, font: Font = 'R', size = 11) =>
  `BT /${font} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${value.replace(/[()\\]/g, '\\$&')}) Tj ET\n`
const line = (x: number, y: number, width: number, thickness = 0.8) =>
  `${thickness} w ${x} ${y} m ${x + width} ${y} l S\n`
const filled = (x: number, y: number, width: number, height: number) => `${x} ${y} ${width} ${height} re f\n`
const image = (x: number, y: number, width: number, height: number) =>
  `q ${width} 0 0 ${height} ${x} ${y} cm /Im Do Q\n`

// A minimal PDF writer: standard fonts, one 1x1 image, raw page content.
async function pdfFile(pages: string[], size: [number, number] = [595, 842]): Promise<string> {
  const font = (name: string) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${8 + i * 2} 0 R`).join(' ')}] >>`,
    font('Times-Roman'),
    font('Times-Bold'),
    font('Times-Italic'),
    '<< /Type /XObject /Subtype /Form /BBox [0 0 595 842] /Length 32 >>\nstream\n0.8 w 85 590 m 485 590 l S      \nendstream',
    '<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 1 >>\nstream\n0\nendstream'
  ]
  pages.forEach((content, i) =>
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${size.join(' ')}] /Contents ${9 + i * 2} 0 R /Resources << /Font << /R 3 0 R /B 4 0 R /I 5 0 R >> /XObject << /Fm 6 0 R /Im 7 0 R >> >> >>`,
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`
    )
  )
  let body = '%PDF-1.4\n'
  const offsets = objects.map((object, i) => {
    const offset = body.length
    body += `${i + 1} 0 obj\n${object}\nendobj\n`
    return String(offset).padStart(10, '0')
  })
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${o} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${body.length}\n%%EOF`
  const file = path.join(folder, `${count++}.pdf`)
  await fs.writeFile(file, body, 'latin1')
  return file
}
const pdf = async (pages: string[], size?: [number, number]): Promise<PdfModel> => readPdf(await pdfFile(pages, size))

const row = (y: number, columnB = 300) => text(100, y, 'Alpha') + text(200, y, 'Beta') + text(columnB, y, 'Gamma')
const page = (changes: { row?: string; heading?: string; rule?: string; image?: string } = {}) =>
  (changes.heading ?? text(85, 770, 'Heading one', 'B', 12)) +
  (changes.row ?? row(700)) +
  (changes.rule ?? line(85, 690, 400)) +
  (changes.image ?? image(200, 400, 150, 100))
const kinds = (reference: PdfModel, actual: PdfModel) =>
  comparePdfs(reference, actual).map(({ level, kind }) => `${level}:${kind}`)

describe('comparing a PDF with its reference', () => {
  let reference: PdfModel
  beforeAll(async () => {
    reference = await pdf([page()])
  })
  const compare = async (pages: string[], size?: [number, number]) => kinds(reference, await pdf(pages, size))

  it('accepts an identical PDF and differences under one point', async () => {
    expect(await compare([page()])).toEqual([])
    expect(await compare([page({ row: row(700.6), rule: line(85.5, 690.4, 400) })])).toEqual([])
  })
  it('accepts the same rule drawn as a line, a thin box or one box per cell', async () => {
    expect(await compare([page({ rule: filled(85, 689.6, 400, 0.8) })])).toEqual([])
    expect(await compare([page({ rule: filled(85, 689.6, 100, 0.8) + filled(185, 689.6, 300, 0.8) })])).toEqual([])
  })
  it.each([
    [
      'a shifted middle column',
      page({ row: text(100, 700, 'Alpha') + text(203, 700, 'Beta') + text(300, 700, 'Gamma') }),
      ['error:position']
    ],
    ['a shifted last column', page({ row: row(700, 303) }), ['error:position']],
    ['a line moved down', page({ row: row(697) }), ['error:position']],
    ['a changed size', page({ heading: text(85, 770, 'Heading one', 'B', 12.5) }), ['error:position', 'error:size']],
    ['lost bold', page({ heading: text(85, 770, 'Heading one', 'R', 12) }), ['error:position', 'error:style']],
    [
      'a missing letter',
      page({ row: text(100, 700, 'Alph') + text(200, 700, 'Beta') + text(300, 700, 'Gamma') }),
      ['error:text-missing', 'error:text-extra']
    ],
    [
      'swapped letters',
      page({ row: text(100, 700, 'Alhpa') + text(200, 700, 'Beta') + text(300, 700, 'Gamma') }),
      ['error:text-missing', 'error:text-extra']
    ],
    ['a missing rule', page({ rule: '' }), ['error:rule-missing']],
    ['an extra rule', page({ rule: line(85, 690, 400) + line(85, 600, 400) }), ['error:rule-extra']],
    ['a longer rule', page({ rule: line(85, 690, 420) }), ['error:rule-position']],
    ['a thicker rule', page({ rule: line(85, 690, 400, 2) }), ['warning:rule-look']],
    ['a moved image', page({ image: image(210, 400, 150, 100) }), ['error:image-position']],
    ['a resized image', page({ image: image(200, 400, 150, 110) }), ['error:image-position']],
    ['a missing image', page({ image: '' }), ['error:image-missing']]
  ])('reports %s', async (_label, content, expected) => {
    expect((await compare([content])).sort()).toEqual([...expected].sort())
  })
  it('reports a table cell that sits lower than its row', async () => {
    const lowered = text(100, 700, 'Alpha') + text(200, 700, 'Beta') + text(300, 698.6, 'Gamma')
    expect(await compare([page({ row: lowered })])).toEqual(['error:position'])
  })
  it('reads nested transforms, scaled line widths, restored state and form objects', async () => {
    const nested = `q 2 0 0 2 0 0 cm q 1 0 0 1 42.5 345 cm 0.4 w 0 0 m 200 0 l S Q Q\n`
    expect(await compare([page({ rule: nested })])).toEqual([])
    const restored = `0.8 w q 5 w 1 0 0 1 50 50 cm Q 85 690 m 485 690 l S\n`
    expect(await compare([page({ rule: restored })])).toEqual([])
    const form = `q 1 0 0 1 0 100 cm /Fm Do Q\n` // draws the rule at y = 590
    expect(await compare([page({ rule: form })])).toEqual([])
  })
  it('reads every part of a path that holds several shapes', async () => {
    const two = await pdf([line(85, 690, 400) + line(85, 600, 400)])
    const oneFill = await pdf(['85 689.6 400 0.8 re 85 599.6 400 0.8 re f\n'])
    const oneStroke = await pdf(['0.8 w 85 690 m 485 690 l 85 600 m 485 600 l S\n'])
    expect(kinds(two, oneFill)).toEqual([])
    expect(kinds(two, oneStroke)).toEqual([])
  })
  it('reports a missing or resized filled area', async () => {
    const area = await pdf([page() + '0.9 g ' + filled(85, 300, 400, 60)])
    expect(kinds(area, reference)).toEqual(['error:area-missing'])
    const taller = await pdf([page() + '0.9 g ' + filled(85, 300, 400, 70)])
    expect(kinds(area, taller)).toEqual(['error:area-position'])
  })
  it('reports an extra page and another paper size', async () => {
    expect(await compare([page(), text(85, 770, 'More')])).toEqual(['error:page-count', 'error:text-extra'])
    expect(await compare([page()], [612, 792])).toEqual(['error:page-size'])
  })
  it('reports text that moved to another page once, not line by line', async () => {
    const two = await pdf([row(700) + text(85, 600, 'One') + text(85, 580, 'Two'), text(85, 770, 'Three')])
    const moved = await pdf([row(700), text(85, 770, 'One') + text(85, 750, 'Two') + text(85, 730, 'Three')])
    expect(kinds(two, moved)).toEqual(['error:text-moved', 'error:position'])
  })
  it('takes a wider tolerance for positions, but not for sizes, styles or text', async () => {
    const check = async (content: string) =>
      comparePdfs(reference, await pdf([content]), 2.5).map((finding) => finding.kind)
    const moved = (by: number) =>
      page({ row: row(700 - by), rule: line(85 + by, 690, 400), image: image(200 + by, 400, 150, 100) })
    expect(await check(moved(2.3))).toEqual([])
    expect((await check(moved(2.8))).sort()).toEqual(['image-position', 'position', 'rule-position'])
    expect(await check(page({ heading: text(85, 770, 'Heading one', 'B', 12.3) }))).toEqual(['size'])
    expect(await check(page({ heading: text(85, 770, 'Heading one', 'I', 12) }))).toContain('style')
  })
  it('allows 2.5 pt for the Markdown template and 1 pt for LaTeX', () => {
    const tolerance = (id: string) => CASES.find((item) => item.id === id)!.tolerance
    expect(tolerance('dl-assignment-markdown-original')).toBe(2.5)
    expect(tolerance('dl-assignment-report-original')).toBe(1)
  })
  it('names the element and how far it moved', async () => {
    const [finding] = comparePdfs(reference, await pdf([page({ row: row(690) })]))
    expect(finding).toMatchObject({ page: 1, level: 'error' })
    expect(finding.message).toContain('Alpha Beta Gamma')
    expect(finding.message).toContain('10,0 pt')
  })
})

describe('checking one PDF on its own', () => {
  const cover = '4 w 85 43 453 756 re S 1.5 w 91 48 442 745 re S\n' + text(150, 500, 'Title') + text(150, 60, 'City')
  const contents =
    text(85, 770, 'Contents', 'B', 14) +
    text(85, 740, '1 Results') +
    text(530, 740, '2') +
    line(85, 66, 453, 0.3) +
    text(500, 50, 'Page i/2')
  const body = (label: string, content: string) => content + line(85, 66, 453, 0.3) + text(500, 50, `Page ${label}/2`)
  const clean = [cover, contents, body('1', text(85, 770, 'Intro')), body('2', text(85, 770, '1. Results', 'B', 12))]

  it('accepts a clean report', async () => {
    const model = await pdf(clean)
    expect(expectedText(model, ['Title', '1. Results'])).toEqual([])
    expect(coverInsideFrame(model)).toEqual([])
    expect(insideMargins(model)).toEqual([])
    expect(overlappingText(model)).toEqual([])
    expect(unresolvedReferences(model)).toEqual([])
    expect(contentsPages(model, ['Results'])).toEqual([])
  })
  it('reports a heading left alone at the bottom of a page', async () => {
    const alone = body('1', text(85, 700, 'Intro') + text(85, 100, '2. Results', 'B', 12))
    expect(strandedHeadings(await pdf([cover, contents, alone])).map((f) => f.kind)).toEqual(['stranded-heading'])
    const followed = body('1', text(85, 700, '2. Results', 'B', 12) + text(85, 680, 'Text'))
    expect(strandedHeadings(await pdf([cover, contents, followed]))).toEqual([])
    // A bold table total is not a heading.
    expect(strandedHeadings(await pdf([cover, contents, body('1', text(85, 700, 'Total 1.2', 'B'))]))).toEqual([])
  })
  it('reports missing or reordered text', async () => {
    const model = await pdf([text(85, 700, 'x = 1 # tiengeViet')])
    expect(expectedText(model, ['tieng Viet']).map((f) => f.kind)).toEqual(['text-missing'])
  })
  it('reports cover text outside the frame and a cover that spills over', async () => {
    const [, ...rest] = clean
    const wide = await pdf([cover + text(480, 300, 'A very long student name'), ...rest])
    expect(coverInsideFrame(wide).map((f) => f.kind)).toEqual(['outside-frame'])
    const spilled = await pdf([cover, text(150, 700, 'City'), ...rest])
    expect(coverInsideFrame(spilled).map((f) => f.kind)).toEqual(['cover-pages'])
    const frameless = await pdf([text(150, 500, 'Title'), ...rest])
    expect(coverInsideFrame(frameless).map((f) => f.kind)).toEqual(['cover-frame'])
  })
  it('reports body text and rules past the margins', async () => {
    const at = async (content: string) =>
      insideMargins(await pdf([cover, contents, body('1', content)])).map((f) => f.kind)
    expect(await at(text(500, 700, 'A line that is too long'))).toEqual(['outside-margins'])
    expect(await at(text(60, 700, 'Left'))).toEqual(['outside-margins'])
    expect(await at(text(85, 58, 'Low'))).toEqual(['outside-margins'])
    expect(await at(line(85, 700, 500))).toEqual(['outside-margins'])
    expect(await at(text(85, 800, 'High'))).toEqual(['outside-margins'])
    expect(await at(image(100, 40, 100, 100))).toEqual(['outside-margins'])
  })
  it('reports a page without its footer line', async () => {
    const model = await pdf([cover, contents, text(85, 700, 'Body') + text(85, 5, 'Very low')])
    expect(insideMargins(model).map((f) => f.kind)).toEqual(['footer-missing'])
  })
  it('reports overlapping text but not neighbouring lines', async () => {
    const overlapping = await pdf([text(85, 700, 'First column text') + text(120, 702, 'Second')])
    expect(overlappingText(overlapping).map((f) => f.kind)).toEqual(['overlap'])
    const neighbours = await pdf([text(85, 700, 'One line') + text(85, 688, 'Next line')])
    expect(overlappingText(neighbours)).toEqual([])
  })
  it('reports unresolved references and wrong contents pages', async () => {
    const model = await pdf([text(85, 700, 'See Table ?? and [?].')])
    expect(unresolvedReferences(model).map((f) => f.kind)).toEqual(['unresolved'])
    const wrong = await pdf([cover, contents.replace('(2)', '(1)'), ...clean.slice(2)])
    expect(contentsPages(wrong, ['Results']).map((f) => f.kind)).toEqual(['contents-page'])
    expect(contentsPages(await pdf(clean), ['Absent']).map((f) => f.kind)).toEqual(['contents-page'])
  })
})

describe('collecting the results of a run', () => {
  it('fails every planned case that has no PDF, an error or an empty PDF', async () => {
    const run = path.join(folder, 'run')
    const [first, second, third, fourth, ...rest] = CASES
    const broken = path.join(folder, 'broken.pdf')
    await fs.writeFile(broken, 'not a pdf')
    await fs.outputJson(path.join(run, 'results.json'), [
      { id: first.id, error: 'Lỗi LaTeX' },
      { id: second.id, pdf: await pdfFile(['']) },
      { id: third.id, pdf: await pdfFile([text(85, 700, 'x')]), error: 'PDF bị thiếu ký tự' },
      { id: fourth.id, pdf: broken }
    ])
    const checked = await checkCases(run, path.resolve('tests/fixtures/report-references'))
    expect(checked.map((item) => item.id)).toEqual(CASES.map((item) => item.id))
    const build = (id: string) =>
      checked
        .find((item) => item.id === id)!
        .findings.filter((f) => f.kind === 'build')
        .map((f) => f.message)
    expect(build(first.id)).toEqual(['Lỗi LaTeX'])
    expect(build(second.id)).toEqual(['PDF không có chữ'])
    expect(build(third.id)).toEqual(['PDF bị thiếu ký tự'])
    expect(build(fourth.id)).toEqual([expect.stringContaining('không đọc được PDF')])
    expect(checked[3].pdf).toBeUndefined()
    for (const item of rest) expect(build(item.id)).toEqual(['không có kết quả biên dịch'])
  })
})

describe('stress case inspectors', () => {
  type Row = [text: string, style?: { bold?: boolean; italic?: boolean }]
  const model = (rows: Row[]): PdfModel => ({
    pages: [[] as Row[], rows].map((lines) => ({
      width: 595,
      height: 842,
      rules: [],
      images: [],
      areas: [],
      lines: lines.map(([value, { bold = false, italic = false } = {}], index): PdfLine => {
        const y = 770 - index * 10
        const chars = [...value.replace(/\s/g, '')].map((char, i) => ({
          char,
          x: 85 + i * 5,
          right: 90 + i * 5,
          y,
          size: 11,
          bold,
          italic,
          family: 'Times',
          exact: true
        }))
        return {
          key: value.replace(/\s/g, ''),
          text: value,
          x: 85,
          right: 85 + chars.length * 5,
          y,
          size: 11,
          chars,
          segments: [0]
        }
      })
    }))
  })
  const missing = (id: string, rows: Row[]) =>
    CASES.find((item) => item.id === id)!
      .inspect(model(rows))
      .filter((finding) => finding.kind === 'text-missing' && finding.message.includes('phần nội dung')).length
  const without = (rows: Row[], from: string, to = '', where: (row: Row) => boolean = () => true): Row[] =>
    rows.map((row) => (where(row) ? [row[0].replace(from, to), row[1]] : row))

  it.each(['dl-assignment-report', 'dl-assignment-markdown'])(
    '%s: code letters do not hide lost body letters',
    (template) => {
      const id = `${template}-letters`
      const good: Row[] = [
        ...LETTERS.map((value): Row => [value]),
        [LETTERS.join(' '), { bold: true }],
        [LETTERS.join(' '), { italic: true }],
        ...LETTERS.map((value, i): Row => [
          template.endsWith('report') ? `${i + 1} # ${value}` : `# ${value}`,
          { italic: template.endsWith('report') }
        ])
      ]
      const code = (row: Row) => row[0].includes('#')
      expect(missing(id, good)).toBe(0)
      expect(
        missing(
          id,
          without(good, 'ế', '', (row) => !row[1]?.bold && !row[1]?.italic && !code(row))
        )
      ).toBe(1)
      expect(
        missing(
          id,
          without(good, 'ế', '', (row) => Boolean(row[1]?.italic) && !code(row))
        )
      ).toBe(1)
      expect(
        missing(
          id,
          without(good, 'ế', '', (row) => Boolean(row[1]?.bold))
        )
      ).toBe(1)
      expect(missing(id, without(good, 'ế', '', code))).toBe(1)
    }
  )
  it.each(['dl-assignment-report', 'dl-assignment-markdown'])(
    '%s: every table row, cell and code argument counts',
    (template) => {
      const id = `${template}-wide`
      const good = WIDE_TEXT.map((value): Row => [value])
      expect(missing(id, good)).toBe(0)
      for (const value of WIDE_TEXT)
        expect(
          missing(
            id,
            good.filter(([other]) => other !== value)
          )
        ).toBe(1)
    }
  )
  it.each(['dl-assignment-report', 'dl-assignment-markdown'])('%s: every caption and reference counts', (template) => {
    const id = `${template}-references`
    const good = REFERENCE_TEXT.map((value): Row => [value])
    expect(missing(id, good)).toBe(0)
    for (const value of REFERENCE_TEXT)
      expect(
        missing(
          id,
          good.filter(([other]) => other !== value)
        )
      ).toBe(1)
  })
})
