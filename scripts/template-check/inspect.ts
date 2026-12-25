import { POSITION_TOLERANCE, points, quote, type Finding } from './compare'
import type { PdfLine, PdfModel, PdfPage } from './model'

const MM = 72 / 25.4
// Margins of the DL and BK reports: left 30 mm, right and top 20 mm.
const LEFT = 30 * MM
const RIGHT_MARGIN = 20 * MM
const TOP_MARGIN = 20 * MM
const compact = (text: string) => text.normalize('NFC').replace(/\s/g, '')
const error = (page: number, kind: string, message: string): Finding => ({ level: 'error', page, kind, message })
const footerLabel = (page: PdfPage): string | undefined =>
  page.lines.map((line) => line.key.match(/^Page(\w+)\/\d+$/)?.[1]).find(Boolean)

export function expectedText(model: PdfModel, expected: string[], place = 'PDF'): Finding[] {
  const text = model.pages.flatMap((page) => page.lines.map((line) => line.key)).join('')
  return expected
    .filter((value) => !text.includes(compact(value)))
    .map((value) => error(1, 'text-missing', `không tìm thấy ${quote(value)} đúng thứ tự trong ${place}`))
}

export function coverInsideFrame(model: PdfModel): Finding[] {
  const [cover, next] = model.pages
  const findings: Finding[] = []
  if (!next?.lines.some((line) => line.key === 'Contents'))
    findings.push(error(2, 'cover-pages', 'bìa không gói gọn trong một trang'))
  const long = cover.rules.filter((rule) => rule.end - rule.start > (rule.vertical ? 700 : 430))
  const inner = (vertical: boolean, middle: number) => {
    const sides = long.filter((rule) => rule.vertical === vertical)
    const low = sides.filter((rule) => rule.at < middle).map((rule) => rule.at + rule.thickness / 2)
    const high = sides.filter((rule) => rule.at > middle).map((rule) => rule.at - rule.thickness / 2)
    return low.length && high.length ? [Math.max(...low), Math.min(...high)] : undefined
  }
  const x = inner(true, cover.width / 2)
  const y = inner(false, cover.height / 2)
  if (!x || !y) return [...findings, error(1, 'cover-frame', 'không thấy đủ bốn cạnh khung bìa')]
  for (const line of cover.lines)
    if (line.x < x[0] || line.right > x[1] || line.y < y[0] || line.y + 0.7 * line.size > y[1])
      findings.push(error(1, 'outside-frame', `${quote(line.text)} tràn ra ngoài khung bìa`))
  return findings
}

export function insideMargins(model: PdfModel): Finding[] {
  return model.pages.slice(1).flatMap((page, index) => {
    const number = index + 2
    const right = page.width - RIGHT_MARGIN
    const footer = page.rules.filter((rule) => !rule.vertical && rule.at < 100 && rule.end - rule.start > 440)
    if (!footer.length) return [error(number, 'footer-missing', 'không thấy đường kẻ chân trang')]
    const bottom = Math.min(...footer.map((rule) => rule.at))
    const ceiling = page.height - TOP_MARGIN
    const findings: Finding[] = []
    const check = (name: string, from: number, to: number, low: number, high: number) => {
      const excess = Math.max(LEFT - from, to - right, bottom - low, high - ceiling)
      if (excess > POSITION_TOLERANCE)
        findings.push(error(number, 'outside-margins', `${name} vượt lề ${points(excess)}`))
    }
    for (const line of page.lines) {
      const low = /^Page\w+\/\d+$/.test(line.key) ? bottom : Math.min(...line.chars.map((char) => char.y))
      check(quote(line.text), line.x, line.right, low, line.y + 0.7 * line.size)
    }
    for (const rule of page.rules)
      if (rule.vertical) check('đường kẻ dọc', rule.at, rule.at, rule.start, rule.end)
      else check('đường kẻ ngang', rule.start, rule.end, rule.at, rule.at)
    for (const [name, boxes] of [
      ['hình', page.images],
      ['vùng tô màu', page.areas]
    ] as const)
      for (const box of boxes) check(name, box.x, box.x + box.width, box.y, box.y + box.height)
    return findings
  })
}

export function overlappingText(model: PdfModel): Finding[] {
  const pieces = (line: PdfLine) =>
    line.segments.map((start, index) => {
      const chars = line.chars.slice(start, line.segments[index + 1])
      const size = Math.max(...chars.map((char) => char.size))
      return {
        text: chars.map((char) => char.char).join(''),
        left: chars[0].x,
        right: Math.max(...chars.map((char) => char.right)),
        bottom: line.y - 0.2 * size,
        top: line.y + 0.7 * size,
        size
      }
    })
  return model.pages.flatMap((page, index) => {
    const all = page.lines.flatMap(pieces)
    return all.flatMap((a, i) =>
      all
        .slice(i + 1)
        .filter(
          (b) =>
            Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
            Math.min(a.top, b.top) - Math.max(a.bottom, b.bottom) > 0.35 * Math.min(a.size, b.size)
        )
        .map((b) => error(index + 1, 'overlap', `${quote(a.text)} và ${quote(b.text)} đè lên nhau`))
    )
  })
}

export function strandedHeadings(model: PdfModel): Finding[] {
  return model.pages.slice(1).flatMap((page, index) => {
    const body = page.lines.filter((line) => !/^Page\w+\/\d+$/.test(line.key))
    const last = body[body.length - 1]
    return last && /^\d+(\.\d+)*\.\p{L}/u.test(last.key) && last.chars.every((char) => char.bold)
      ? [error(index + 2, 'stranded-heading', `tiêu đề ${quote(last.text)} nằm trơ ở cuối trang`)]
      : []
  })
}

// Code is printed on a filled background in every report template.
export function codeBackground(model: PdfModel, isCode: (line: PdfLine) => boolean): Finding[] {
  return model.pages.flatMap((page, index) =>
    page.lines
      .filter(isCode)
      .filter(
        (line) =>
          !page.areas.some(
            (area) =>
              area.y <= line.y &&
              area.y + area.height >= line.y &&
              area.x <= line.right &&
              area.x + area.width >= line.right
          )
      )
      .map((line) => error(index + 1, 'code-background', `${quote(line.text)} không có nền code`))
  )
}

export function unresolvedReferences(model: PdfModel): Finding[] {
  return model.pages.flatMap((page, index) =>
    page.lines
      .filter((line) => /\?\?|\[\?|\?\]/.test(line.key))
      .map((line) => error(index + 1, 'unresolved', `tham chiếu chưa có số trong ${quote(line.text)}`))
  )
}

export function contentsPages(model: PdfModel, headings: string[]): Finding[] {
  const number = '[\\d.]*'
  return headings.flatMap((heading) => {
    const title = compact(heading).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const listed = model.pages
      .filter((page) => /^[ivxlc]+$/.test(footerLabel(page) ?? ''))
      .flatMap((page) => page.lines.map((line) => line.key.match(new RegExp(`^${number}${title}(\\d+)$`))?.[1]))
      .find(Boolean)
    const printed = model.pages.find(
      (page) =>
        /^\d+$/.test(footerLabel(page) ?? '') &&
        page.lines.some((line) => new RegExp(`^${number}${title}$`).test(line.key))
    )
    const actual = printed && footerLabel(printed)
    return listed && listed === actual
      ? []
      : [
          error(
            2,
            'contents-page',
            `mục lục ghi ${quote(heading)} ở trang ${listed ?? '(không có)'}, thực tế ở trang ${actual ?? '(không có)'}`
          )
        ]
  })
}
