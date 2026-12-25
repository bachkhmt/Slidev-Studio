import fs from 'node:fs/promises'
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs'

// Positions are PDF points from the bottom-left corner of the page.
export interface PdfChar {
  char: string
  x: number
  right: number
  y: number
  size: number
  bold: boolean
  italic: boolean
  family: string
  // False when x was estimated from the width of the surrounding text run.
  exact: boolean
}
export interface PdfLine {
  key: string // text without whitespace and leader dots
  text: string
  x: number
  right: number
  y: number
  size: number
  chars: PdfChar[]
  segments: number[] // indexes in chars where a separate piece of text (a table cell) starts
}
export interface PdfRule {
  vertical: boolean
  start: number
  end: number
  at: number // centre line
  thickness: number
  color: string
}
export interface PdfBox {
  x: number
  y: number
  width: number
  height: number
}
export interface PdfArea extends PdfBox {
  color: string
}
export interface PdfPage {
  width: number
  height: number
  lines: PdfLine[]
  rules: PdfRule[]
  images: PdfBox[]
  areas: PdfArea[] // filled shapes, such as a code background
}
export interface PdfModel {
  pages: PdfPage[]
}

type Matrix = number[]
const multiply = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[2] * b[1],
  a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3],
  a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4],
  a[1] * b[4] + a[3] * b[5] + a[5]
]
const transformBox = (m: Matrix, x0: number, y0: number, x1: number, y1: number): PdfBox => {
  const corners = [
    [x0, y0],
    [x1, y0],
    [x0, y1],
    [x1, y1]
  ].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]])
  const xs = corners.map(([x]) => x)
  const ys = corners.map(([, y]) => y)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }
}

function fontFamily(name: string): string {
  const plain = name.replace(/^[A-Z]{6}\+/, '')
  // The same Times design under its pdfTeX and OpenType names.
  if (/^(NimbusRom|TeXGyreTermes|Times-)/.test(plain)) return 'Times'
  return plain.replace(/[-,].*$/, '').replace(/(PS)?MT$/, '')
}

interface TextRun {
  text: string
  x: number
  y: number
  width: number
  size: number
  font: string
}

function buildLines(runs: TextRun[]): PdfLine[] {
  const rows: Array<{ y: number; runs: TextRun[] }> = []
  for (const run of runs) {
    const row = rows.find((item) => Math.abs(item.y - run.y) < 1.5)
    if (row) row.runs.push(run)
    else rows.push({ y: run.y, runs: [run] })
  }
  return rows
    .sort((a, b) => b.y - a.y)
    .map((row): PdfLine | undefined => {
      const chars: PdfChar[] = []
      for (const run of row.runs.sort((a, b) => a.x - b.x)) {
        const letters = [...run.text.normalize('NFC')]
        const advance = run.width / letters.length
        letters.forEach((char, index) => {
          if (!char.trim()) return
          chars.push({
            char,
            x: run.x + advance * index,
            right: run.x + advance * (index + 1),
            y: run.y,
            size: run.size,
            bold: /Bold|Medi|Black/i.test(run.font),
            italic: /Ital|Obli/i.test(run.font),
            family: fontFamily(run.font),
            exact: index === 0
          })
        })
      }
      // Leader dots differ between engines and carry no content.
      const kept = chars.filter((char, index) => {
        if (char.char !== '.') return true
        let from = index
        let to = index
        while (chars[from - 1]?.char === '.') from--
        while (chars[to + 1]?.char === '.') to++
        return to - from < 3
      })
      if (!kept.length) return undefined
      const segments: number[] = []
      let text = ''
      kept.forEach((char, index) => {
        const gap = index ? char.x - kept[index - 1].right : Infinity
        if (gap > 0.9 * char.size || gap < -0.3 * char.size) segments.push(index)
        text += (index && gap > 0.12 * char.size ? ' ' : '') + char.char
      })
      return {
        key: kept.map((char) => char.char).join(''),
        text,
        x: kept[0].x,
        right: Math.max(...kept.map((char) => char.right)),
        y: kept[0].y,
        size: Math.max(...kept.map((char) => char.size)),
        chars: kept,
        segments
      }
    })
    .filter((line) => line !== undefined)
}

function mergeRules(rules: PdfRule[]): PdfRule[] {
  const merged: PdfRule[] = []
  for (const rule of [...rules].sort((a, b) => a.start - b.start)) {
    const previous = merged.find(
      (item) =>
        item.vertical === rule.vertical &&
        item.color === rule.color &&
        Math.abs(item.at - rule.at) < 0.2 &&
        Math.abs(item.thickness - rule.thickness) < 0.1 &&
        rule.start - item.end < 0.5
    )
    if (previous) previous.end = Math.max(previous.end, rule.end)
    else merged.push({ ...rule })
  }
  return merged.filter((rule) => rule.end - rule.start >= 5)
}

const strokes = new Set([
  OPS.stroke,
  OPS.closeStroke,
  OPS.fillStroke,
  OPS.eoFillStroke,
  OPS.closeFillStroke,
  OPS.closeEOFillStroke
])
const fills = new Set([OPS.fill, OPS.eoFill])
const images = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject])

type Point = [number, number]
// Splits pdf.js path data (operator, coordinates, …) into its separate shapes.
function shapes(data: ArrayLike<number> | null | undefined): Point[][] {
  const result: Point[][] = []
  const coordinates = [2, 2, 6, 4, 0] // move, line, cubic curve, quadratic curve, close
  for (let index = 0; data && index < data.length;) {
    const operator = data[index++]
    const count = coordinates[operator]
    if (count === undefined) throw new Error(`Đường vẽ PDF không nhận ra: ${operator}`)
    const shape = result[result.length - 1]
    if (operator === 4) shape?.push(shape[0])
    else {
      const points: Point[] = []
      for (let offset = 0; offset < count; offset += 2) points.push([data[index + offset], data[index + offset + 1]])
      if (operator === 0) result.push(points)
      else shape?.push(...points)
    }
    index += count
  }
  return result.filter((shape) => shape.length > 1)
}

function readGraphics(fnArray: number[], argsArray: any[]): Pick<PdfPage, 'rules' | 'images' | 'areas'> {
  let state = { matrix: [1, 0, 0, 1, 0, 0] as Matrix, lineWidth: 1, fill: '#000000', stroke: '#000000' }
  const stack: Array<typeof state> = []
  const rules: PdfRule[] = []
  const boxes: PdfBox[] = []
  const areas: PdfArea[] = []
  const rule = (box: PdfBox, thickness: number, color: string) => {
    const vertical = box.height > box.width
    const middle = vertical ? box.x + box.width / 2 : box.y + box.height / 2
    const start = vertical ? box.y : box.x
    rules.push({ vertical, start, end: start + (vertical ? box.height : box.width), at: middle, thickness, color })
  }
  fnArray.forEach((operation, index) => {
    const args = argsArray[index]
    if (operation === OPS.save) stack.push({ ...state })
    else if (operation === OPS.restore || operation === OPS.paintFormXObjectEnd) state = stack.pop() ?? state
    else if (operation === OPS.transform) state.matrix = multiply(state.matrix, args)
    else if (operation === OPS.paintFormXObjectBegin) {
      stack.push({ ...state })
      if (args[0]) state.matrix = multiply(state.matrix, args[0])
    } else if (operation === OPS.setLineWidth) state.lineWidth = args[0]
    else if (operation === OPS.setGState) {
      for (const [key, value] of args[0]) if (key === 'LW') state.lineWidth = value
    } else if (operation === OPS.setFillRGBColor) state.fill = args[0]
    else if (operation === OPS.setStrokeRGBColor) state.stroke = args[0]
    else if (images.has(operation)) boxes.push(transformBox(state.matrix, 0, 0, 1, 1))
    else if (operation === OPS.constructPath) {
      const parts = shapes(args[1]?.[0])
      if (strokes.has(args[0])) {
        const { matrix } = state
        const width = state.lineWidth * Math.sqrt(Math.abs(matrix[0] * matrix[3] - matrix[1] * matrix[2]))
        // A frame becomes its four sides; slanted and curved lines do not occur in these templates.
        for (const points of parts)
          points.slice(1).forEach(([x, y], end) => {
            const box = transformBox(matrix, ...points[end], x, y)
            if (Math.min(box.width, box.height) < 0.5) rule(box, width, state.stroke)
          })
      } else if (fills.has(args[0]) && state.fill !== '#ffffff')
        for (const points of parts) {
          const xs = points.map(([x]) => x)
          const ys = points.map(([, y]) => y)
          const box = transformBox(state.matrix, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys))
          const thickness = Math.min(box.width, box.height)
          if (thickness <= 6) rule(box, thickness, state.fill)
          else areas.push({ ...box, color: state.fill })
        }
    }
  })
  return { rules: mergeRules(rules), images: boxes, areas }
}

// Read files one after another: concurrent reads in one process make pdf.js reject valid pages.
export async function readPdf(file: string): Promise<PdfModel> {
  const document = await getDocument({ data: new Uint8Array(await fs.readFile(file)), verbosity: 0 }).promise
  try {
    const pages: PdfPage[] = []
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number)
      const { fnArray, argsArray } = await page.getOperatorList()
      const { items } = await page.getTextContent()
      const runs = items.flatMap((item): TextRun[] =>
        'str' in item && item.str.trim()
          ? [
              {
                text: item.str,
                x: item.transform[4],
                y: item.transform[5],
                width: item.width,
                size: Math.hypot(item.transform[2], item.transform[3]),
                font: page.commonObjs.has(item.fontName) ? page.commonObjs.get(item.fontName).name : item.fontName
              }
            ]
          : []
      )
      const [left, bottom, right, top] = page.view
      pages.push({
        width: right - left,
        height: top - bottom,
        lines: buildLines(runs),
        ...readGraphics(fnArray, argsArray)
      })
    }
    return { pages }
  } finally {
    await document.destroy()
  }
}
