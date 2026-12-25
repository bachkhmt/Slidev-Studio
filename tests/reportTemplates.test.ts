// Compiles the bundled LaTeX-based report templates with the real Pandoc and Tectonic.
// Skipped when the tools are missing; `npm run test:report:prepare` installs Tectonic.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import path from 'path'
import os from 'os'
import fs from 'fs-extra'
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs'

vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('../electron/services/projectStore', () => ({
  projectStore: { addProjectFromFolder: async (root: string) => ({ path: root }) }
}))
import { ReportManager } from '../electron/services/reportManager'
import { Scaffolder } from '../electron/services/scaffolder'
import { compilerRuntime } from '../electron/services/compilerRuntime'
import { pandocCommand } from '../electron/services/reportPandoc'

const runtime = path.resolve('.cache/report-runtime')
process.env.SLIDEV_STUDIO_TEST_TECTONIC ??= path.join(runtime, process.platform === 'win32' ? 'tectonic.exe' : 'tectonic')
process.env.SLIDEV_STUDIO_TEST_TEX_CACHE ??= path.join(runtime, 'tex-cache')
const hasTectonic = Boolean(await compilerRuntime.command())
const hasPandoc = await pandocCommand().then(() => true, () => false)

const TITLE = 'Dự báo chất lượng không khí'
const AUTHOR = 'Nguyễn Thị Ngọc Ánh'
// Every Vietnamese letter that needs more than Latin-1.
const LETTERS =
  'ăắằẳẵặ âấầẩẫậ đ êếềểễệ ôốồổỗộ ơớờởỡợ ưứừửữự ảãạ ẻẽẹ ỉĩị ỏọ ủũụ ỳỷỹỵ ĂẮẰẲẴẶ ẤẦẨẪẬ Đ ẾỀỂỄỆ ỐỒỔỖỘ ƠỚỜỞỠỢ ƯỨỪỬỮỰ'

let root: string
beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-report-templates-'))
})
afterAll(() => fs.remove(root))

async function readPdf(file: string): Promise<{ text: string; fills: Set<unknown> }> {
  const document = await getDocument({ data: new Uint8Array(await fs.readFile(file)), verbosity: 0 }).promise
  const pages: string[] = []
  const fills = new Set<unknown>()
  for (let page = 1; page <= document.numPages; page++) {
    const content = await document.getPage(page)
    const { items } = await content.getTextContent()
    const { fnArray, argsArray } = await content.getOperatorList()
    fnArray.forEach((operation, index) => {
      if (operation === OPS.setFillRGBColor) fills.add(argsArray[index]?.[0])
    })
    pages.push(items.map((item) => ('str' in item ? item.str + (item.hasEOL ? ' ' : '') : '')).join(''))
  }
  await document.destroy()
  return { text: pages.join(' ').normalize('NFC').replace(/\s+/g, ' '), fills }
}
let reading: Promise<unknown> = Promise.resolve()

async function compile(name: string, templateId: string, edit: (source: string) => string) {
  const markdown = templateId === 'BK_style2_md'
  const entry = markdown ? 'main.md' : 'main.tex'
  await new Scaffolder().createProject({ name, targetDir: root, templateId, title: TITLE, author: AUTHOR })
  const project = path.join(root, name)
  const main = path.join(project, entry)
  await fs.writeFile(main, edit(await fs.readFile(main, 'utf8')))
  const manager = new ReportManager()
  const result = await manager.compile(name, project, entry, markdown ? 'pandoc-latex' : undefined)
  expect(result.state, `${result.error}\n${result.logs.slice(-15).join('\n')}`).toBe('ready')
  const file = await manager.pdfPath(project, entry)
  // Reading PDFs concurrently in one Node process makes pdf.js reject valid pages.
  const pdf = reading.then(() => readPdf(file))
  reading = pdf.catch(() => {})
  return { result, ...(await pdf) }
}
const compact = (text: string) => text.replace(/\s/g, '')
// Keep the cover metadata and replace the sample sections.
const markdownBody = (body: string) => (source: string) =>
  `${source.match(/^---\n[\s\S]*?\n---\n/)![0]}\n${body}\n`

describe.skipIf(!hasTectonic).concurrent('BK_style2_latex compiled with Tectonic', () => {
  it('prints Vietnamese in the cover, body, styles and code', { timeout: 120000 }, async () => {
    const { result, text } = await compile('latex', 'BK_style2_latex', (source) =>
      source.replace(
        '\\section{Problem Definition}',
        () =>
          `\\section{Đặt vấn đề}\n${LETTERS}\n\n\\textbf{Kết quả đậm} \\textit{Ưu điểm nghiêng}\n\n` +
          '\\begin{lstlisting}\nx = 1  # chú thích tiếng Việt được giữ\n\\end{lstlisting}\n'
      )
    )
    expect(text).toContain(TITLE)
    expect(text).toContain(AUTHOR)
    expect(text).toContain('Đặt vấn đề')
    expect(compact(text)).toContain(compact(LETTERS))
    expect(text).toContain('Kết quả đậm')
    expect(text).toContain('Ưu điểm nghiêng')
    expect(compact(text)).toContain('#chúthíchtiếngViệtđượcgiữ')
    expect(result.warning).toBeUndefined()
  })
})

describe.skipIf(!hasTectonic).concurrent('dl-assignment-report compiled with Tectonic', () => {
  it('keeps Vietnamese letters in order inside code', { timeout: 120000 }, async () => {
    const { result, text } = await compile('dl', 'dl-assignment-report', (source) =>
      source.replace(
        '\\end{document}',
        () =>
          `\\section{Mã nguồn}\n\\begin{lstlisting}\n# chú thích tiếng Việt được giữ\n# ${LETTERS}\n\\end{lstlisting}\n\\end{document}`
      )
    )
    expect(compact(text)).toContain('#chúthíchtiếngViệtđượcgiữ')
    // Drop the line numbers of the wrapped listing before comparing.
    expect(compact(text).replace(/\d/g, '')).toContain(compact(LETTERS))
    expect(result.warning).toBeUndefined()
  })
})

describe.skipIf(!hasTectonic || !hasPandoc).concurrent('BK_style2_md compiled with Pandoc and Tectonic', () => {
  it('prints Vietnamese in the cover, body, styles and code', { timeout: 120000 }, async () => {
    const { result, text } = await compile('md-text', 'BK_style2_md', markdownBody(
      `# Đặt vấn đề\n\n${LETTERS}\n\n**Kết quả đậm** *Ưu điểm nghiêng*\n\n- Mục thứ nhất\n\n` +
      '```python\nx = 1  # chú thích tiếng Việt được giữ\n```'
    ))
    expect(text).toContain(TITLE)
    expect(text).toContain(AUTHOR)
    expect(text).toContain('Đặt vấn đề')
    expect(compact(text)).toContain(compact(LETTERS))
    expect(text).toContain('Kết quả đậm')
    expect(text).toContain('Ưu điểm nghiêng')
    expect(text).toContain('Mục thứ nhất')
    expect(compact(text)).toContain('#chúthíchtiếngViệtđượcgiữ')
    expect(result.warning).toBeUndefined()
  })

  it.each([
    ['a table without a caption', 'md-table', '| Mô hình | Sai số |\n|---|---:|\n| Hồi quy | 1,2 |', ['Mô hình', 'Hồi quy']],
    [
      'a table with wrapped columns',
      'md-wide-table',
      `| Mô hình | Mô tả |\n|---|----------|\n| Hồi quy | ${'Huấn luyện trên dữ liệu nhiều năm. '.repeat(5)}|`,
      ['Hồi quy', 'Huấn luyện']
    ],
    ['an image without a size', 'md-image', 'Trước ảnh.\n\n![Biểu đồ](image/hcmut.png)\n\nSau ảnh.', ['Trước ảnh.', 'Sau ảnh.']],
    ['strikethrough', 'md-strike', 'Đã ~~loại bỏ phương án cũ~~ rồi.', ['loại bỏ phương án cũ']]
  ])('compiles %s', { timeout: 120000 }, async (_label, name, body, expected) => {
    const { result, text } = await compile(name, 'BK_style2_md', markdownBody(`# Mục\n\n${body}`))
    for (const value of expected) expect(text).toContain(value)
    expect(result.warning).toBeUndefined()
  })

  it('numbers, lists and cross-references a captioned Markdown image', { timeout: 120000 }, async () => {
    const { text } = await compile('md-figure', 'BK_style2_md', markdownBody(
      '# Mục\n\nXem Hình \\ref{fig:logo}.\n\n![Biểu đồ kết quả](image/hcmut.png){#fig:logo width=30%}\n\nSau ảnh.'
    ))
    expect(text).toContain('Figure 1: Biểu đồ kết quả')
    expect(text).toMatch(/List of Figures 1 Biểu đồ kết quả/)
    expect(text).toContain('Xem Hình 1.')
    // The figure stays where it was written.
    expect(text.indexOf('Figure 1: Biểu đồ')).toBeLessThan(text.indexOf('Sau ảnh.'))
  })

  it('prints code blocks on the grey listing background', { timeout: 120000 }, async () => {
    const plain = await compile('md-plain', 'BK_style2_md', markdownBody('# Mục\n\nKhông có code.'))
    const code = await compile('md-code', 'BK_style2_md', markdownBody(
      '# Mục có `mã trong dòng`\n\n```js\nconst tên = "giá trị" // chú thích\n```\n\n- Mục con\n\n  ```\n  không có ngôn ngữ\n  ```'
    ))
    expect([...plain.fills]).not.toContain('#f8f8f8')
    expect([...code.fills]).toContain('#f8f8f8')
    expect(compact(code.text)).toContain('consttên="giátrị"//chúthích')
    expect(compact(code.text)).toContain('khôngcóngônngữ')
    expect(code.text).toContain('mã trong dòng')
  })

  it('numbers Markdown and LaTeX citations from references.bib', { timeout: 120000 }, async () => {
    const { text } = await compile('md-cite', 'BK_style2_md', markdownBody(
      '# Mục\n\nTheo ngoặc [@sample-reference, tr. 5].\n\nTheo lệnh \\cite{sample-reference}.'
    ))
    expect(compact(text)).toContain('Theongoặc[1,tr.5].')
    expect(compact(text)).toContain('Theolệnh[1].')
    expect(text.toLowerCase()).toContain('[reference title]')
    expect(text).not.toContain('sample-reference')
  })
})
