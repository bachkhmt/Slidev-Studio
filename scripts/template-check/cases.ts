import {
  codeBackground,
  contentsPages,
  coverInsideFrame,
  expectedText,
  insideMargins,
  overlappingText,
  strandedHeadings,
  unresolvedReferences
} from './inspect'
import type { Finding } from './compare'
import type { PdfLine, PdfModel } from './model'

export interface TemplateCase {
  id: string
  template: string
  name: string
  title?: string
  author?: string
  // Changes the main file of a freshly created project.
  edit: (source: string) => string
  // PDF in tests/fixtures/report-references that this case must match.
  reference?: string
  // How far, in points, elements may sit from the reference.
  tolerance: number
  inspect: (model: PdfModel) => Finding[]
}

// Every Vietnamese letter that needs more than Latin-1, in lines short enough for a code block.
export const LETTERS = [
  'ăắằẳẵặ âấầẩẫậ đ êếềểễệ',
  'ôốồổỗộ ơớờởỡợ ưứừửữự ảãạ',
  'ẻẽẹ ỉĩị ỏọ ủũụ ỳỷỹỵ',
  'ĂẮẰẲẴẶ ẤẦẨẪẬ Đ ẾỀỂỄỆ',
  'ỐỒỔỖỘ ƠỚỜỞỠỢ ƯỨỪỬỮỰ'
]
const LONG_TITLE = 'Dự báo chất lượng không khí đô thị bằng mạng học sâu kết hợp dữ liệu quan trắc '
  .repeat(3)
  .slice(0, 200)
  .trim()
const two = (value: number) => String(value).padStart(2, '0')
const STUDENTS = Array.from({ length: 6 }, (_, i) => `Nguyễn Hoàng Thị Phương Anh ${i + 1}`)
const PARAGRAPH =
  'Ô nhiễm không khí ở Thành phố Hồ Chí Minh đang ngày càng nghiêm trọng; những người dễ bị ảnh hưởng gồm trẻ nhỏ và người lớn tuổi.'
const LONG_CODE = `ket_qua = du_bao(${Array.from({ length: 12 }, (_, i) => `tham_so_${two(i + 1)}`).join(', ')})`
const ROWS = Array.from({ length: 60 }, (_, i) => `Dòng thứ ${two(i + 1)}`)
const COLUMNS = Array.from({ length: 8 }, (_, i) => two(i + 1))
// Numbers have two digits so that no expected text is part of another one.
export const WIDE_TEXT = [
  ...ROWS.map((row, i) => `${row} ${i + 1}`),
  ...COLUMNS.flatMap((column) => [`Cột ${column}`, `Ô${column}`]),
  ...Array.from({ length: 12 }, (_, i) => `tham_so_${two(i + 1)}`)
]
export const REFERENCE_TEXT = [1, 2].flatMap((i) => [
  `Figure ${i}: Hình thử ${i}`,
  `Table ${i}: Bảng thử ${i}`,
  `Xem Hình ${i} và Bảng ${i}.`
])

const replaceOnce = (source: string, from: string | RegExp, to: string): string => {
  const result = source.replace(from, () => to)
  if (result === source) throw new Error(`Không tìm thấy vị trí chèn nội dung thử: ${from}`)
  return result
}

interface Body {
  letters: string
  students: (source: string) => string
  wide: string
  references: string
}

const latex: Body = {
  letters:
    `\\section{Bộ chữ}\n${LETTERS.join('\n\n')}\n\n\\textbf{${LETTERS.join(' ')}}\n\n\\textit{${LETTERS.join(' ')}}\n\n` +
    `\\begin{lstlisting}\n${LETTERS.map((line) => `# ${line}`).join('\n')}\n\\end{lstlisting}`,
  students: (source) =>
    replaceOnce(
      source,
      /& \\normalsize \[STUDENT NAME 2\][\s\S]*?\[ID\] \\\\\n(?=\\end\{tabular\})/,
      `${STUDENTS.slice(1)
        .map((student) => `& \\normalsize ${student} \\hspace{1em} [ID] \\\\[2pt]`)
        .join('\n')}\n`
    ),
  wide:
    `\\section{Bảng và mã dài}\n\\begin{longtable}{lr}\n\\toprule\nTên & Giá trị \\\\\n\\midrule\n\\endhead\n${ROWS.map((row, i) => `${row} & ${i + 1} \\\\`).join('\n')}\n\\bottomrule\n\\end{longtable}\n\n` +
    `\\begin{tabularx}{\\linewidth}{${'L'.repeat(8)}}\n\\toprule\n${COLUMNS.map((i) => `Cột ${i}`).join(' & ')} \\\\\n\\midrule\n${COLUMNS.map((i) => `Ô${i}`).join(' & ')} \\\\\n\\bottomrule\n\\end{tabularx}\n\n` +
    `\\begin{lstlisting}\n${LONG_CODE}\n\\end{lstlisting}`,
  references: [1, 2]
    .map(
      (i) =>
        `\\section{Phần kết quả ${i}}\nXem Hình~\\ref{fig:${i}} và Bảng~\\ref{tab:${i}}.\n` +
        `\\begin{table}[H]\\centering\\caption{Bảng thử ${i}}\\label{tab:${i}}\\begin{tabular}{lr}\\toprule Tên & Số \\\\ \\midrule A & ${i} \\\\ \\bottomrule\\end{tabular}\\end{table}\n` +
        `\\begin{figure}[H]\\centering\\missinggraphic{Ảnh}\\caption{Hình thử ${i}}\\label{fig:${i}}\\end{figure}\n\\newpage`
    )
    .join('\n')
}

const markdown: Body = {
  letters:
    `# Bộ chữ\n\n${LETTERS.join('\n\n')}\n\n**${LETTERS.join(' ')}**\n\n*${LETTERS.join(' ')}*\n\n` +
    `\`\`\`python\n${LETTERS.map((line) => `# ${line}`).join('\n')}\n\`\`\``,
  students: (source) =>
    replaceOnce(
      source,
      /  - name: "\[STUDENT NAME 2\]"[\s\S]*?(?=---\n)/,
      STUDENTS.slice(1)
        .map((student) => `  - name: "${student}"\n    id: "[ID]"\n`)
        .join('')
    ),
  wide:
    `# Bảng và mã dài\n\n| Tên | Giá trị |\n|---|---:|\n${ROWS.map((row, i) => `| ${row} | ${i + 1} |`).join('\n')}\n\n` +
    `| ${COLUMNS.map((i) => `Cột ${i}`).join(' | ')} |\n|${'---|'.repeat(8)}\n| ${COLUMNS.map((i) => `Ô${i}`).join(' | ')} |\n\n` +
    `\`\`\`python\n${LONG_CODE}\n\`\`\``,
  // This renderer has no page break or \ref: text fills the pages and references are written by hand.
  references: [1, 2]
    .map(
      (i) =>
        `# Phần kết quả ${i}\n\nXem Hình ${i} và Bảng ${i}.\n\nTable: Bảng thử ${i}\n\n| Tên | Số |\n|---|---:|\n| A | ${i} |\n\n` +
        `![Hình thử ${i}](image/figure-placeholder.svg)\n\n${`${PARAGRAPH}\n\n`.repeat(14)}`
    )
    .join('')
}

const TEMPLATES = [
  {
    template: 'dl-assignment-report',
    tolerance: 1,
    body: latex,
    place: (source: string, body: string) => replaceOnce(source, '\\include{1-Sample Section}', body)
  },
  {
    template: 'dl-assignment-markdown',
    // The browser's Times has slightly different letter widths than LaTeX's (2.1 pt on the longest line).
    tolerance: 2.5,
    body: markdown,
    place: (source: string, body: string) => replaceOnce(source, /(?<=^---\n[\s\S]*?\n---\n)[\s\S]*$/, `\n${body}\n`)
  }
]

const common = (model: PdfModel): Finding[] => [
  ...coverInsideFrame(model),
  ...insideMargins(model),
  ...overlappingText(model),
  ...strandedHeadings(model),
  ...unresolvedReferences(model)
]

export const CASES: TemplateCase[] = TEMPLATES.flatMap(({ template, tolerance, body, place }) => {
  const make = (id: string, item: Omit<TemplateCase, 'id' | 'template' | 'tolerance'>): TemplateCase => ({
    id: `${template}-${id}`,
    template,
    tolerance,
    ...item
  })
  return [
    make('original', {
      name: 'So với bản gốc',
      reference: 'dl-assignment.pdf',
      edit: (source) => source,
      inspect: () => []
    }),
    make('letters', {
      name: 'Bộ chữ Việt',
      title: LETTERS.slice(0, 3).join(' '),
      author: 'Nguyễn Thị Ngọc Ánh',
      edit: (source) => place(source, body.letters),
      inspect: (model) => {
        // Code lines start with "#", after a line number in LaTeX. They must not stand in for body text.
        const isCode = (line: PdfLine) => /^\d*#/.test(line.key)
        const body = { pages: model.pages.slice(1) }
        const text = body.pages.flatMap((page) => page.lines).filter((line) => !isCode(line))
        const styled = (bold: boolean, italic: boolean) =>
          text.flatMap((line) => line.chars.filter((char) => char.bold === bold && char.italic === italic))
        const only = (bold: boolean, italic: boolean): PdfModel => ({
          pages: [
            {
              ...model.pages[0],
              lines: [
                {
                  ...text[0],
                  key: styled(bold, italic)
                    .map((char) => char.char)
                    .join('')
                }
              ]
            }
          ]
        })
        return [
          ...common(model),
          ...expectedText({ pages: model.pages.slice(0, 1) }, [...LETTERS.slice(0, 3), 'Nguyễn Thị Ngọc Ánh'], 'bìa'),
          ...expectedText(only(false, false), LETTERS, 'phần nội dung chữ thường'),
          ...expectedText(only(true, false), LETTERS, 'phần nội dung in đậm'),
          ...expectedText(only(false, true), LETTERS, 'phần nội dung in nghiêng'),
          ...expectedText(
            body,
            LETTERS.map((line) => `# ${line}`),
            'phần nội dung code'
          ),
          ...codeBackground(body, isCode)
        ]
      }
    }),
    make('long-cover', {
      name: 'Bìa dài (tiêu đề 200 ký tự, 6 sinh viên)',
      title: LONG_TITLE,
      author: STUDENTS[0],
      edit: body.students,
      inspect: (model) => [
        ...common(model),
        ...expectedText({ pages: model.pages.slice(0, 1) }, [LONG_TITLE, ...STUDENTS], 'bìa')
      ]
    }),
    make('wide', {
      name: 'Bảng nhiều trang, bảng 8 cột, dòng code dài',
      edit: (source) => place(source, body.wide),
      inspect: (model) => [...common(model), ...expectedText(model, WIDE_TEXT, 'phần nội dung')]
    }),
    make('references', {
      name: 'Mục lục, số hình, số bảng',
      edit: (source) => place(source, body.references),
      inspect: (model) => [
        ...common(model),
        ...expectedText(model, REFERENCE_TEXT, 'phần nội dung'),
        ...contentsPages(model, ['Phần kết quả 1', 'Phần kết quả 2'])
      ]
    })
  ]
})
