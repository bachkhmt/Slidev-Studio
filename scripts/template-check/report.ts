import fs from 'node:fs/promises'
import path from 'node:path'
import { createCanvas, type Canvas } from '@napi-rs/canvas'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { Finding } from './compare'

export interface CheckedCase {
  id: string
  template: string
  name: string
  findings: Finding[]
  pdf?: string
  reference?: string
}

const SCALE = 1.5

async function render(file: string): Promise<Canvas[]> {
  const document = await getDocument({ data: new Uint8Array(await fs.readFile(file)), verbosity: 0 }).promise
  try {
    const pages: Canvas[] = []
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number)
      const viewport = page.getViewport({ scale: SCALE })
      const canvas = createCanvas(Math.round(viewport.width), Math.round(viewport.height))
      await page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport }).promise
      pages.push(canvas)
    }
    return pages
  } finally {
    await document.destroy()
  }
}

// Red: only in the reference. Blue-green: only in the current PDF. Black: both.
function overlay(reference: Canvas | undefined, actual: Canvas | undefined): Canvas {
  const width = Math.max(reference?.width ?? 0, actual?.width ?? 0)
  const height = Math.max(reference?.height ?? 0, actual?.height ?? 0)
  const pixels = (source: Canvas | undefined) => {
    const context = createCanvas(width, height).getContext('2d')
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, width, height)
    if (source) context.drawImage(source, 0, 0)
    return context.getImageData(0, 0, width, height).data
  }
  const [a, b] = [pixels(reference), pixels(actual)]
  const result = createCanvas(width, height)
  const context = result.getContext('2d')
  const image = context.createImageData(width, height)
  for (let i = 0; i < a.length; i += 4) {
    const expected = (a[i] + a[i + 1] + a[i + 2]) / 3
    const current = (b[i] + b[i + 1] + b[i + 2]) / 3
    image.data[i] = current
    image.data[i + 1] = expected
    image.data[i + 2] = expected
    image.data[i + 3] = 255
  }
  context.putImageData(image, 0, 0)
  return result
}

const escape = (text: string) =>
  text.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]!)

export async function writeReport(folder: string, cases: CheckedCase[]): Promise<string> {
  const images = path.join(folder, 'images')
  await fs.mkdir(images, { recursive: true })
  const sections: string[] = []
  for (const item of cases) {
    const actual = item.pdf ? await render(item.pdf) : []
    const reference = item.reference ? await render(item.reference) : []
    const pages: string[] = []
    for (let index = 0; index < Math.max(actual.length, reference.length); index++) {
      const shown: Array<[string, Canvas | undefined]> = item.reference
        ? [
            ['Bản gốc', reference[index]],
            ['Hiện tại', actual[index]],
            ['Chồng hai bản', overlay(reference[index], actual[index])]
          ]
        : [['Hiện tại', actual[index]]]
      const figures = await Promise.all(
        shown.map(async ([label, canvas], column) => {
          if (!canvas) return `<figure><p>Không có trang này</p><figcaption>${label}</figcaption></figure>`
          const name = `${item.id}-${index + 1}-${column}.png`
          await fs.writeFile(path.join(images, name), await canvas.encode('png'))
          return `<figure><img loading="lazy" src="images/${name}" alt="${label}, trang ${index + 1}"><figcaption>${label}, trang ${index + 1}</figcaption></figure>`
        })
      )
      const findings = item.findings.filter((finding) => finding.page === index + 1)
      pages.push(
        `<div class="page">${figures.join('')}</div>${findings.length ? `<ul>${findings.map((f) => `<li class="${f.level}">${f.level === 'error' ? 'Lỗi' : 'Cảnh báo'}: ${escape(f.message)}</li>`).join('')}</ul>` : ''}`
      )
    }
    const loose = item.findings.filter((finding) => finding.page > pages.length)
    const errors = item.findings.filter((finding) => finding.level === 'error').length
    sections.push(
      `<details ${errors ? 'open' : ''}><summary><b class="${errors ? 'error' : 'ok'}">${errors ? `Không đạt, ${errors} lỗi` : 'Đạt'}</b> ${escape(item.template)}: ${escape(item.name)}</summary>${loose.map((f) => `<p class="${f.level}">${escape(f.message)}</p>`).join('')}${pages.join('')}</details>`
    )
  }
  const file = path.join(folder, 'index.html')
  await fs.writeFile(
    file,
    `<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Kiểm tra mẫu báo cáo</title><style>
body{font:15px/1.5 system-ui,sans-serif;margin:24px;color:#1b1f24;background:#f4f5f7}details{background:#fff;border:1px solid #d5d9df;border-radius:6px;padding:12px 16px;margin:12px 0}summary{cursor:pointer}
.page{display:flex;gap:12px;margin-top:16px;overflow-x:auto}figure{margin:0;flex:0 1 420px;min-width:240px}img{width:100%;border:1px solid #d5d9df;background:#fff}figcaption{font-size:13px;color:#59636e}
.error{color:#b42318}.warning{color:#8a5a00}.ok{color:#1a7f37}</style>
<h1>Kiểm tra mẫu báo cáo</h1><p>Ảnh chồng: <span style="color:#e00000">đỏ</span> chỉ có ở bản gốc, <span style="color:#008b8b">xanh</span> chỉ có ở bản hiện tại, đen là trùng nhau.</p>${sections.join('\n')}</html>`
  )
  return file
}
