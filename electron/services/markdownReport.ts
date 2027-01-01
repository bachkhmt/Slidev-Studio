import fs from 'fs-extra'
import path from 'path'
import { createRequire } from 'module'
import { parseDocument } from 'yaml'
import MarkdownIt from 'markdown-it'
import katex from 'katex'
import { canonicalPath } from '../utils/path'

const require = createRequire(import.meta.url)
const escape = (value: unknown): string =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!
  )

export interface MarkdownReportMetadata {
  title?: string
  assignment?: string
  course?: string
  courseCode?: string
  topic?: string
  class?: string
  supervisor?: string
  major?: string
  date?: string
  logo?: string
  students?: Array<{ name: string; id?: string }>
}

export function parseMarkdownReport(source: string): { metadata: MarkdownReportMetadata; body: string } {
  const match = source.replace(/^\uFEFF/, '').match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
  if (!match) throw new Error('Báo cáo cần phần thông tin YAML ở đầu file, nằm giữa hai dòng ---.')
  const document = parseDocument(match[1])
  if (document.errors.length) throw new Error(`Thông tin báo cáo chưa hợp lệ: ${document.errors[0].message}`)
  const metadata = document.toJS({ maxAliasCount: 20 })
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata))
    throw new Error('Thông tin báo cáo phải là một đối tượng YAML.')
  return { metadata, body: source.replace(/^\uFEFF/, '').slice(match[0].length) }
}

async function imageData(root: string, source: string): Promise<string> {
  if (typeof source !== 'string' || !source)
    throw new Error('Ảnh báo cáo phải là đường dẫn tương đối trong dự án.')
  let decoded = source
  try {
    decoded = decodeURIComponent(source)
  } catch {
    throw new Error('Đường dẫn ảnh báo cáo không hợp lệ.')
  }
  if (!decoded || /^(?:[a-z][a-z0-9+.-]*:|[\\/])/i.test(decoded))
    throw new Error('Ảnh báo cáo phải là đường dẫn tương đối trong dự án.')
  const file = canonicalPath(path.resolve(root, decoded))
  const relative = path.relative(canonicalPath(root), file)
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Ảnh báo cáo nằm ngoài dự án.')
  const mime: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml'
  }
  const type = mime[path.extname(file).toLowerCase()]
  if (!type) throw new Error('Ảnh báo cáo cần có định dạng PNG, JPG, WebP, GIF hoặc SVG.')
  const stat = await fs.stat(file)
  if (!stat.isFile() || stat.size > 5 * 1024 * 1024) throw new Error('Mỗi ảnh báo cáo phải nhỏ hơn 5 MB.')
  return `data:${type};base64,${(await fs.readFile(file)).toString('base64')}`
}

function isEscaped(src: string, index: number): boolean {
  let slashes = 0
  for (let i = index - 1; i >= 0 && src[i] === '\\'; i--) slashes++
  return slashes % 2 === 1
}

function addMath(md: ReturnType<typeof MarkdownIt>, onMath: () => void) {
  md.inline.ruler.after('backticks', 'report_math', (state, silent) => {
    const start = state.pos
    if (state.src[start] !== '$' || state.src[start + 1] === '$') return false
    const nextChar = state.src[start + 1]
    if (!nextChar || /\s/.test(nextChar)) return false
    let end = start + 1
    while ((end = state.src.indexOf('$', end)) >= 0) {
      if (!isEscaped(state.src, end)) break
      end++
    }
    if (end < 0 || end === start + 1) return false
    // Disallow whitespace immediately before closing `$` or a digit immediately after (e.g. "$5 and $10").
    if (/\s/.test(state.src[end - 1])) return false
    if (/\d/.test(state.src[end + 1] || '')) return false
    if (!silent) {
      const token = state.push('report_math', 'math', 0)
      token.content = state.src.slice(start + 1, end)
    }
    state.pos = end + 1
    return true
  })
  md.block.ruler.before('fence', 'report_math_block', (state, start, end, silent) => {
    const line = state.src.slice(state.bMarks[start] + state.tShift[start], state.eMarks[start]).trim()
    if (!line.startsWith('$$')) return false
    // Support single-line display math: $$ ... $$
    if (line.length > 4 && line.endsWith('$$')) {
      if (silent) return true
      const token = state.push('report_math_block', 'math', 0)
      token.content = line.slice(2, -2).trim()
      token.block = true
      state.line = start + 1
      return true
    }
    if (line !== '$$') return false
    let close = start + 1
    while (close < end && state.src.slice(state.bMarks[close], state.eMarks[close]).trim() !== '$$') close++
    if (close === end) throw new Error(`Khối công thức ở dòng ${start + 1} chưa đóng bằng $$.`)
    if (silent) return true
    const token = state.push('report_math_block', 'math', 0)
    token.content = state.getLines(start + 1, close, state.blkIndent, false)
    token.block = true
    state.line = close + 1
    return true
  })
  for (const type of ['report_math', 'report_math_block'])
    md.renderer.rules[type] = (tokens, index) => {
      onMath()
      return katex.renderToString(tokens[index].content, {
        displayMode: type === 'report_math_block',
        throwOnError: false,
        trust: false,
        maxExpand: 1000,
        strict: false
      })
    }
}

// A closing row that is bold throughout is a total: it gets its own rule, like \\midrule in the LaTeX report.
function markTotalRows(tokens: ReturnType<ReturnType<typeof MarkdownIt>['parse']>) {
  let rows: number[] = []
  tokens.forEach((token, index) => {
    if (token.type === 'tbody_open') rows = []
    else if (token.type === 'tr_open') rows.push(index)
    else if (token.type === 'tbody_close' && rows.length > 1) {
      const last = rows[rows.length - 1]
      const cells = tokens.slice(last, index).filter((item) => item.type === 'inline' && item.content.trim())
      const bold = cells.every((cell) => {
        const parts = (cell.children || []).filter((child) => child.type !== 'text' || child.content)
        return (
          parts[0]?.type === 'strong_open' &&
          parts.findIndex((child) => child.type === 'strong_close') === parts.length - 1
        )
      })
      if (cells.length && bold) tokens[last].attrSet('class', 'total')
    }
  })
}

let mathStyle: string | undefined
async function katexStyle(): Promise<string> {
  if (mathStyle) return mathStyle
  const cssPath = require.resolve('katex/dist/katex.min.css')
  let css = await fs.readFile(cssPath, 'utf8')
  const fonts = [...new Set(css.match(/fonts\/[A-Za-z0-9_-]+\.woff2/g) || [])]
  for (const font of fonts)
    css = css
      .split(font)
      .join(`data:font/woff2;base64,${(await fs.readFile(path.join(path.dirname(cssPath), font))).toString('base64')}`)
  mathStyle = css
  return css
}

export async function markdownReportHtml(root: string, source: string): Promise<string> {
  if (source.length > 2 * 1024 * 1024) throw new Error('Nội dung báo cáo vượt giới hạn 2 MB.')
  const { metadata: info, body } = parseMarkdownReport(source)
  const md = new MarkdownIt({ html: false, linkify: true, typographer: true })
  let hasMath = false
  addMath(md, () => {
    hasMath = true
  })
  const renderInlineSafe = (text: string): string => {
    const inlineTokens = md.parseInline(text, {})
    for (const parent of inlineTokens) {
      if (!parent.children) continue
      // Replace any embedded image tokens in headings/captions/TOC with their alt text so raw src URLs cannot violate CSP.
      parent.children = parent.children.map((child) => {
        if (child.type !== 'image') return child
        child.type = 'text'
        child.tag = ''
        child.attrs = null
        return child
      })
    }
    return md.renderer.render(inlineTokens, md.options, {})
  }
  const tableCaptions = new Map<number, { id: string; html: string }>()
  md.renderer.rules.table_open = (tokens, index) => {
    let columns = 0
    for (let pos = index + 1; pos < tokens.length && tokens[pos].type !== 'tr_close'; pos++)
      if (tokens[pos].type === 'th_open') columns++
    const caption = tableCaptions.get(index)
    const open = `<table${columns >= 5 ? ' class="wide-table"' : ''}>`
    return caption ? `${open}<caption id="${caption.id}">${caption.html}</caption>` : open
  }
  const headings: Array<{ id: string; title: string; level: number; number: string }> = []
  const figures: Array<{ id: string; title: string }> = [],
    tables: Array<{ id: string; title: string }> = []
  const numbers = [0, 0, 0, 0]
  md.renderer.rules.heading_open = (tokens, index) => {
    const level = Math.min(4, Number(tokens[index].tag.slice(1)))
    numbers[level - 1]++
    for (let pos = level; pos < numbers.length; pos++) numbers[pos] = 0
    const number = numbers.slice(0, level).filter(Boolean).join('.')
    const title = tokens[index + 1]?.content || ''
    const id = `section-${headings.length + 1}`
    headings.push({ id, title, level, number })
    return `<${tokens[index].tag} id="${id}"><span>${number}.</span> `
  }
  const tokens = md.parse(body, {})
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]
    if (token.type === 'paragraph_open' && tokens[index + 1]?.type === 'inline') {
      const inline = tokens[index + 1]
      if (/^Table:\s*/i.test(inline.content)) {
        const title = inline.content.replace(/^Table:\s*/i, '')
        const id = `table-${tables.length + 1}`
        tables.push({ id, title })
        const captionHtml = `<b>Table</b> ${tables.length}: ${renderInlineSafe(title)}`
        // Attach directly to the immediately following table_open token so orphan `Table:` paragraphs
        // never swallow intervening prose into a later table's <caption>.
        if (tokens[index + 3]?.type === 'table_open') {
          tokens.splice(index, 3)
          tableCaptions.set(index, { id, html: captionHtml })
          index--
          continue
        }
        token.type = 'report_table_caption'
        token.content = `<p class="caption" id="${id}">${captionHtml}</p>`
        tokens.splice(index + 1, 2)
      } else if (inline.children?.length === 1 && inline.children[0].type === 'image') {
        const image = inline.children[0]
        const title = image.content
        const id = `figure-${figures.length + 1}`
        figures.push({ id, title })
        const data = await imageData(root, String(image.attrGet('src') || ''))
        token.type = 'report_figure'
        token.content = `<figure id="${id}"><img src="${data}" alt="${escape(title)}"><figcaption><b>Figure</b> ${figures.length}: ${renderInlineSafe(title)}</figcaption></figure>`
        tokens.splice(index + 1, 2)
      }
    }
    for (const child of token.children || [])
      if (child.type === 'image') child.attrSet('src', await imageData(root, String(child.attrGet('src') || '')))
  }
  markTotalRows(tokens)
  md.renderer.rules.report_table_caption = (items, index) => items[index].content
  md.renderer.rules.report_figure = (items, index) => items[index].content
  const content = md.renderer.render(tokens, md.options, {})
  const logo = await imageData(root, typeof info.logo === 'string' ? info.logo : 'image/hcmut.png')
  const students = Array.isArray(info.students)
    ? (info.students as unknown[])
        .slice(0, 20)
        .map((student) => {
          if (student && typeof student === 'object') {
            const entry = student as { name?: unknown; id?: unknown }
            return { name: String(entry.name ?? ''), id: entry.id != null ? String(entry.id) : undefined }
          }
          if (typeof student === 'string' && student.trim()) return { name: student.trim(), id: undefined }
          return null
        })
        .filter((item): item is { name: string; id: string | undefined } => item !== null)
    : []
  const list = (items: Array<{ id: string; title: string; level?: number; number?: string }>, numbered: boolean) =>
    items
      .map(
        (item, index) =>
          `<div class="toc-row toc-${numbered ? item.level : 'list'}"><span class="toc-number">${numbered ? escape(item.number) : index + 1}</span><span class="toc-title">${renderInlineSafe(item.title)}</span><i></i><span data-page-target="${item.id}">1</span></div>`
      )
      .join('')
  const contentsHtml = list(
    headings.filter((heading) => heading.level <= 3),
    true
  )
  const figuresHtml = list(figures, false)
  const tablesHtml = list(tables, false)
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; script-src 'none'"><title>${escape(info.title || 'Report')}</title><style>${REPORT_CSS}${hasMath ? await katexStyle() : ''}</style></head><body>
    <section class="sheet cover"><div class="cover-frame"></div><div class="cover-frame inner"></div>
      <div class="institution"><div>VIETNAM NATIONAL UNIVERSITY, HO CHI MINH CITY</div><div>HO CHI MINH CITY UNIVERSITY OF TECHNOLOGY</div><div>FACULTY OF COMPUTER SCIENCE AND ENGINEERING</div></div>
      <img class="logo" src="${logo}" alt="HCMUT">
      <div class="assignment">ASSIGNMENT ${escape(info.assignment || '[N]')}</div>
      <div class="course">${escape(info.course || '[Course Name]')} — ${escape(info.courseCode || '[Course Code]')}</div>
      <div class="topic">${escape(info.topic || '[Assignment Topic]')}</div>
      <div class="report-title">${escape(info.title || '[Report Title: Subtitle]')}</div>
      <div class="major">MAJOR: ${escape(info.major || 'COMPUTER SCIENCE')}</div>
      <table class="cover-details"><tbody><tr><th>CLASS:</th><td>${escape(info.class || '[Class]')}</td></tr><tr><th>SUPERVISOR:</th><td>${escape(info.supervisor || '[Supervisor Name]')}</td></tr><tr><td colspan="2" class="separator">— o0o —</td></tr>${students.map((student, index) => `<tr class="student"><th>${index === 0 ? 'STUDENT:' : ''}</th><td>${escape(student.name)} <span class="student-id">${escape(student.id || '[ID]')}</span></td></tr>`).join('')}</tbody></table>
      <div class="city">HO CHI MINH CITY, ${escape(info.date || '[Month Year]')}</div>
    </section>
    <section class="sheet contents" data-number="i"><div class="page-content"><h1>Contents</h1>${contentsHtml}</div><footer>Page i/<span data-total>1</span></footer></section>
    <section class="sheet lists" data-number="ii"><div class="page-content"><h1>List of Figures</h1>${figuresHtml}<h1>List of Tables</h1>${tablesHtml}</div><footer>Page ii/<span data-total>1</span></footer></section>
    <div id="report-source">${content}</div></body></html>`
}

const REPORT_CSS = `
/* Sizes and spacing follow the original LaTeX report: 10.91pt text on a 20.32pt line, A4 with 30/20/20/30mm margins. */
@page{size:A4;margin:0}
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:white;color:black;font-family:"Times New Roman","Liberation Serif",serif;font-size:10.91pt;line-height:20.32pt}
.sheet{width:210mm;height:297mm;position:relative;overflow:hidden;break-after:page}
.sheet:last-child{break-after:auto}
.page-content{position:absolute;left:30mm;right:20mm;top:20mm;bottom:30mm;padding-top:.45pt;overflow:hidden}
.page-content>:first-child{margin-top:0!important}
footer{position:absolute;top:775.75pt;left:30mm;right:20mm;padding-top:2.3pt;text-align:right;font-size:7.97pt;line-height:12pt}
/* Contents pages sit 28pt lower than the report body, as in LaTeX. */
.contents .page-content,.lists .page-content{top:84.58pt;bottom:57.1pt}
.contents footer,.lists footer{top:803.65pt}
/* A border is at least one printer pixel; scaled boxes give the thinner LaTeX rules. */
h1::after,footer::before,.report-title::before,.report-title::after{content:"";position:absolute;left:0;right:0;height:4px;background:black;transform-origin:top}
h1::after{bottom:-4px;margin-bottom:.4pt;background:#c8c8c8;transform:scaleY(.167)}
footer::before{top:0;transform:scaleY(.167)}

h1,h2,h3,h4{font-size:10.91pt;margin:11.96pt 0 3.99pt;break-after:avoid}
h1{position:relative;font-size:11.96pt;margin:18.18pt 0 0;padding-bottom:.55pt}
h3{font-style:italic;margin:9.96pt 0 1.99pt}
h4{margin:9.96pt 0 1.99pt}
h1+h2,h1+h3,h1+h4{margin-top:6.37pt}
h2+h3,h2+h4,h3+h4{margin-top:0}
h1>span:first-child,h2>span:first-child,h3>span:first-child,h4>span:first-child{margin-right:.445em}
p{margin:0 0 6.77pt}
p,li{text-align:justify}
p.continues{text-align-last:justify}
p:has(+table>caption),ul:has(+table>caption),ol:has(+table>caption){margin-bottom:1.49pt}
p:has(+figure),ul:has(+figure),ol:has(+figure){margin-bottom:4.6pt}
ul,ol{margin:0 0 6.77pt;padding-left:27.3pt}
li{margin:0 0 6.77pt}
li>ul,li>ol{margin-top:6.77pt}
.continued-item::marker{content:""}
blockquote{border-left:2pt solid #c8c8c8;margin:0 0 6.77pt;padding-left:10pt}
hr{border:0;border-top:.4pt solid #c8c8c8}
a{color:#005faa;text-decoration:none}
code{font-family:Consolas,Menlo,monospace;font-size:.9em}
pre{margin:6.42pt 0 12.3pt;padding:0 6pt;border-left:2.5pt solid #c8c8c8;background:#f8f8f8;font-size:8.97pt;line-height:16.44pt;white-space:pre-wrap;overflow-wrap:anywhere}
pre code{font-size:inherit}
img{max-width:100%;max-height:220mm}
body .katex{font-size:1.05em}
.katex-display{margin:3mm 0;overflow:visible}
.page-content p,.page-content li{overflow-wrap:anywhere}

/* Tables keep their natural width, centred, with booktabs rules. The paginator adds .fit when one is too wide. */
table{border-collapse:separate;border-spacing:0;margin:1.49pt auto 13.15pt;max-width:100%;line-height:13.54pt;overflow-wrap:break-word}
h1+table:not(:has(>caption)),h2+table:not(:has(>caption)),h3+table:not(:has(>caption)),h4+table:not(:has(>caption)){margin-top:6.77pt}
th,td{padding:0 5.98pt;text-align:left;vertical-align:baseline}
thead th{padding-top:2.14pt;padding-bottom:2.75pt;border-top:.75pt solid black;border-bottom:.75pt solid black}
tbody tr:first-child td{padding-top:1.98pt}
tbody tr:has(+tr.total) td{padding-bottom:2.76pt}
tbody tr.total td{padding-top:1.98pt;border-top:.75pt solid black}
tbody tr.total td:first-child{text-align:left!important}
tbody tr:last-child td{padding-bottom:2.91pt;border-bottom:.75pt solid black}
tr{break-inside:avoid}
caption{padding-bottom:7.54pt;line-height:20.32pt;text-align:center}
table.wide-table{font-size:9pt;line-height:12pt}
table.wide-table caption{font-size:10.91pt}
table.wide-table th,table.wide-table td{padding-left:3pt;padding-right:3pt}
table.fit{width:100%;table-layout:fixed;overflow-wrap:anywhere}
body table .katex{font-size:1em}
figure{margin:4.6pt 0 20.8pt;text-align:center;break-inside:avoid}
figure img{display:block;margin:0 auto}
figcaption{margin-top:5.6pt}
.caption{text-align:center;margin:1.49pt 0 7.54pt}

/* Contents: a number column per level, then the title, dots and the page number. */
.toc-row{display:flex;align-items:baseline}
.toc-row>*{flex-shrink:0}
.toc-row .toc-title{min-width:0;flex-shrink:1}
.toc-row i{flex:1 1 12pt;min-width:12pt;overflow:hidden;font-style:normal;white-space:nowrap;text-align:right;letter-spacing:5.45pt}
.toc-row>span:last-child{min-width:16.9pt;text-align:right}
.toc-1{margin-top:10.91pt;font-weight:bold}
h1+.toc-1{margin-top:3.8pt}
.toc-2,.toc-list{padding-left:16.36pt}
.toc-3{padding-left:41.45pt}
.toc-number{min-width:25.09pt}
.toc-1 .toc-number{min-width:16.36pt}
.toc-3 .toc-number{min-width:34.91pt}
h1+.toc-list{margin-top:-.4pt}
#report-source{position:absolute;left:-10000px;top:0;width:160mm;visibility:hidden}

/* Cover. Only the logo gives way when a long title or many students need the room. */
.cover-frame{position:absolute;left:83.04pt;right:54.69pt;top:40.52pt;bottom:40.52pt;border:4pt solid black}
.cover-frame.inner{left:89.96pt;right:61.61pt;top:47.43pt;bottom:47.43pt;border-width:1.5pt}
.cover{display:flex;flex-direction:column;padding:96.53pt 20mm 50.66pt 30mm;text-align:center;font-weight:bold}
.cover>*{flex-shrink:0;margin-left:10pt;margin-right:10pt}
.cover .cover-frame{margin:0}
.institution{font-size:12.95pt;line-height:22.32pt}
.institution>:first-child{margin-bottom:3.58pt}
.cover .logo{flex:0 1 160.38pt;min-height:60pt;width:226.77pt;object-fit:contain;align-self:center;margin:1.14pt 0 10.09pt}
.assignment,.topic{font-size:14.35pt;line-height:24.31pt}
.course{font-size:17.22pt;line-height:24.31pt;margin-top:-.97pt;margin-bottom:.97pt}
.course,.topic{text-transform:uppercase}
.cover .report-title{position:relative;margin:18.66pt 34.01pt 21.41pt;padding:11.46pt 0 19.95pt;font-size:17.22pt;line-height:20.32pt}
.report-title::before{top:0;transform:scaleY(.377)}
.report-title::after{top:100%;margin-top:-1.13pt;transform:scaleY(.377)}
.major{font-size:11.96pt}
.cover .cover-details{align-self:center;margin:17.35pt 0 0;line-height:20.32pt;font-weight:normal}
.cover .cover-details th,.cover .cover-details td{padding:0 5.98pt 6pt;border:0;white-space:nowrap}
.cover .cover-details th{text-align:right}
.cover .cover-details .separator{text-align:center;font-weight:bold}
.cover .cover-details .student th,.cover .cover-details .student td{padding-bottom:2pt}
.cover .cover-details tr:last-child th,.cover .cover-details tr:last-child td{padding-bottom:0}
.student-id{margin-left:13.45pt}
.city{margin-top:auto;padding-top:6pt;font-weight:normal}
`
