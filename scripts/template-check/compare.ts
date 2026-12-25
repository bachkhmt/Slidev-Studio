import type { PdfBox, PdfLine, PdfModel, PdfRule } from './model'

export interface Finding {
  level: 'error' | 'warning'
  page: number
  kind: string
  message: string
}

export const POSITION_TOLERANCE = 1
const SIZE_TOLERANCE = 0.2
// The position of a letter inside a text run is estimated, so it gets more room.
const ESTIMATED_TOLERANCE = 3

export const points = (value: number): string => `${Math.abs(value).toFixed(1).replace('.', ',')} pt`
export const quote = (text: string): string => `"${text.length > 60 ? `${text.slice(0, 57)}…` : text}"`
const horizontal = (value: number): string => `${points(value)} sang ${value > 0 ? 'phải' : 'trái'}`
const verticalShift = (value: number): string => `${points(value)} ${value > 0 ? 'lên trên' : 'xuống dưới'}`

// Pairs the closest items first; whatever is left has no counterpart.
function pair<T>(reference: T[], actual: T[], distance: (a: T, b: T) => number) {
  const candidates = reference
    .flatMap((a, i) => actual.map((b, j) => ({ i, j, distance: distance(a, b) })))
    .filter((item) => Number.isFinite(item.distance))
    .sort((a, b) => a.distance - b.distance)
  const usedReference = new Set<number>()
  const usedActual = new Set<number>()
  const pairs: Array<[T, T]> = []
  for (const { i, j } of candidates) {
    if (usedReference.has(i) || usedActual.has(j)) continue
    usedReference.add(i)
    usedActual.add(j)
    pairs.push([reference[i], actual[j]])
  }
  return {
    pairs,
    missing: reference.filter((_, i) => !usedReference.has(i)),
    extra: actual.filter((_, j) => !usedActual.has(j))
  }
}

function compareLine(page: number, reference: PdfLine, actual: PdfLine, tolerance: number): Finding[] {
  const findings: Finding[] = []
  const name = quote(reference.text)
  const shifts: string[] = []
  const left = actual.x - reference.x
  const right = actual.right - reference.right
  const up = actual.y - reference.y
  if (Math.abs(left) > tolerance) shifts.push(`mép trái lệch ${horizontal(left)}`)
  if (Math.abs(right) > tolerance) shifts.push(`mép phải lệch ${horizontal(right)}`)
  if (Math.abs(up) > tolerance) shifts.push(`lệch ${verticalShift(up)}`)
  for (const start of new Set([...reference.segments, ...actual.segments])) {
    if (!start) continue
    const a = reference.chars[start]
    const b = actual.chars[start]
    const shift = b.x - a.x
    const drop = b.y - actual.y - (a.y - reference.y)
    const allowed = a.exact && b.exact ? tolerance : Math.max(tolerance, ESTIMATED_TOLERANCE)
    const end = reference.segments.find((index) => index > start)
    const cell = quote(
      reference.chars
        .slice(start, end)
        .map((char) => char.char)
        .join('')
    )
    if (Math.abs(shift) > allowed) shifts.push(`phần ${cell} lệch ${horizontal(shift)}`)
    if (Math.abs(drop) > tolerance) shifts.push(`phần ${cell} lệch ${verticalShift(drop)} so với dòng`)
  }
  if (shifts.length) findings.push({ level: 'error', page, kind: 'position', message: `${name}: ${shifts.join(', ')}` })
  if (reference.chars.some((char, index) => Math.abs(char.size - actual.chars[index].size) > SIZE_TOLERANCE))
    findings.push({
      level: 'error',
      page,
      kind: 'size',
      message: `${name}: cỡ chữ ${points(actual.size)}, bản gốc ${points(reference.size)}`
    })
  const styled = reference.chars.filter(
    (char, index) => char.bold !== actual.chars[index].bold || char.italic !== actual.chars[index].italic
  )
  if (styled.length)
    findings.push({
      level: 'error',
      page,
      kind: 'style',
      message: `${name}: khác kiểu đậm/nghiêng ở ${quote(styled.map((char) => char.char).join(''))}`
    })
  return findings
}

const channels = (color: string) => [1, 3, 5].map((index) => parseInt(color.slice(index, index + 2), 16))
const ruleName = (rule: PdfRule) =>
  `đường kẻ ${rule.vertical ? 'dọc' : 'ngang'} tại ${rule.vertical ? 'x' : 'y'} = ${points(rule.at)}`

function compareRules(page: number, reference: PdfRule[], actual: PdfRule[], tolerance: number): Finding[] {
  const { pairs, missing, extra } = pair(reference, actual, (a, b) =>
    a.vertical === b.vertical ? Math.abs(a.at - b.at) + Math.abs(a.start - b.start) + Math.abs(a.end - b.end) : Infinity
  )
  const findings: Finding[] = []
  for (const [a, b] of pairs) {
    const shifts = [
      ['vị trí', b.at - a.at],
      ['điểm đầu', b.start - a.start],
      ['điểm cuối', b.end - a.end]
    ].filter(([, shift]) => Math.abs(shift as number) > tolerance)
    if (shifts.length)
      findings.push({
        level: 'error',
        page,
        kind: 'rule-position',
        message: `${ruleName(a)}: ${shifts.map(([label, shift]) => `${label} lệch ${points(shift as number)}`).join(', ')}`
      })
    const colors = [channels(a.color), channels(b.color)]
    if (
      Math.abs(a.thickness - b.thickness) > 0.3 ||
      colors[0].some((value, index) => Math.abs(value - colors[1][index]) > 40)
    )
      findings.push({
        level: 'warning',
        page,
        kind: 'rule-look',
        message: `${ruleName(a)}: nét ${points(b.thickness)} màu ${b.color}, bản gốc ${points(a.thickness)} màu ${a.color}`
      })
  }
  for (const rule of missing)
    findings.push({ level: 'error', page, kind: 'rule-missing', message: `thiếu ${ruleName(rule)}` })
  for (const rule of extra)
    findings.push({ level: 'error', page, kind: 'rule-extra', message: `thừa ${ruleName(rule)}` })
  return findings
}

function compareBoxes<T extends PdfBox>(
  page: number,
  kind: 'image' | 'area',
  reference: T[],
  actual: T[],
  tolerance: number
): Finding[] {
  const name = kind === 'image' ? 'hình' : 'vùng tô màu'
  const { pairs, missing, extra } = pair(
    reference,
    actual,
    (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.width - b.width) + Math.abs(a.height - b.height)
  )
  const findings: Finding[] = []
  for (const [a, b] of pairs) {
    const shifts = [
      ['lệch ngang', b.x - a.x],
      ['lệch dọc', b.y - a.y],
      ['chiều rộng khác', b.width - a.width],
      ['chiều cao khác', b.height - a.height]
    ].filter(([, shift]) => Math.abs(shift as number) > tolerance)
    if (shifts.length)
      findings.push({
        level: 'error',
        page,
        kind: `${kind}-position`,
        message: `${name} ${points(a.width)} × ${points(a.height)}: ${shifts.map(([label, shift]) => `${label} ${points(shift as number)}`).join(', ')}`
      })
  }
  if (missing.length)
    findings.push({ level: 'error', page, kind: `${kind}-missing`, message: `thiếu ${missing.length} ${name}` })
  if (extra.length)
    findings.push({ level: 'error', page, kind: `${kind}-extra`, message: `thừa ${extra.length} ${name}` })
  return findings
}

const families = (model: PdfModel) =>
  new Set(model.pages.flatMap((page) => page.lines.flatMap((line) => line.chars.map((char) => char.family))))

// The tolerance covers positions only; sizes, styles, text and paper size have fixed limits.
export function comparePdfs(reference: PdfModel, actual: PdfModel, tolerance = POSITION_TOLERANCE): Finding[] {
  const findings: Finding[] = []
  if (reference.pages.length !== actual.pages.length)
    findings.push({
      level: 'error',
      page: Math.min(reference.pages.length, actual.pages.length) + 1,
      kind: 'page-count',
      message: `có ${actual.pages.length} trang, bản gốc ${reference.pages.length} trang`
    })
  const resized = reference.pages.findIndex((page, index) => {
    const other = actual.pages[index]
    return other && (Math.abs(page.width - other.width) > 1 || Math.abs(page.height - other.height) > 1)
  })
  if (resized >= 0) {
    const [a, b] = [reference.pages[resized], actual.pages[resized]]
    findings.push({
      level: 'error',
      page: resized + 1,
      kind: 'page-size',
      message: `khổ giấy ${points(b.width)} × ${points(b.height)}, bản gốc ${points(a.width)} × ${points(a.height)}`
    })
  }

  const empty = { lines: [], rules: [], images: [], areas: [] }
  const pages = Array.from({ length: Math.max(reference.pages.length, actual.pages.length) }, (_, index) => {
    const a = reference.pages[index] ?? empty
    const b = actual.pages[index] ?? empty
    return {
      number: index + 1,
      a,
      b,
      ...pair(a.lines as PdfLine[], b.lines as PdfLine[], (x, y) =>
        x.key === y.key ? Math.abs(x.y - y.y) + Math.abs(x.x - y.x) : Infinity
      )
    }
  })

  // Text that slid onto another page is one problem, however many lines it has.
  const moved = new Map<string, { from: number; to: number; lines: PdfLine[] }>()
  for (const from of pages)
    from.missing = from.missing.filter((line) => {
      const to = pages.find((page) => page.extra.some((other) => other.key === line.key))
      if (!to) return true
      to.extra.splice(
        to.extra.findIndex((other) => other.key === line.key),
        1
      )
      const key = `${from.number}-${to.number}`
      const group = moved.get(key) ?? { from: from.number, to: to.number, lines: [] }
      group.lines.push(line)
      moved.set(key, group)
      return false
    })
  for (const { from, to, lines } of moved.values())
    findings.push({
      level: 'error',
      page: from,
      kind: 'text-moved',
      message: `${lines.length} dòng chuyển sang trang ${to}, bắt đầu từ ${quote(lines[0].text)}`
    })

  for (const page of pages) {
    for (const line of page.missing)
      findings.push({ level: 'error', page: page.number, kind: 'text-missing', message: `thiếu ${quote(line.text)}` })
    for (const line of page.extra)
      findings.push({ level: 'error', page: page.number, kind: 'text-extra', message: `thừa ${quote(line.text)}` })
    for (const [a, b] of page.pairs.sort((x, y) => y[0].y - x[0].y))
      findings.push(...compareLine(page.number, a, b, tolerance))
    findings.push(...compareRules(page.number, page.a.rules, page.b.rules, tolerance))
    findings.push(...compareBoxes(page.number, 'image', page.a.images, page.b.images, tolerance))
    findings.push(...compareBoxes(page.number, 'area', page.a.areas, page.b.areas, tolerance))
  }

  const [expectedFonts, actualFonts] = [families(reference), families(actual)]
  const added = [...actualFonts].filter((family) => !expectedFonts.has(family))
  if (added.length)
    findings.push({
      level: 'warning',
      page: 1,
      kind: 'font',
      message: `dùng font ${added.join(', ')}; bản gốc dùng ${[...expectedFonts].join(', ')}`
    })
  return findings
}
