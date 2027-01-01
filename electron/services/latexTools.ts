import fs from 'fs-extra'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { gunzip } from 'node:zlib'
import { promisify } from 'node:util'
import { canonicalPath } from '../utils/path'
import type { LatexIssue, SyncPoint } from '../../shared/reports'

export function projectSource(root: string, name: string) {
  if (!name || name.length > 4096 || name.includes('\0') || !/\.(tex|bib|sty|cls)$/i.test(name)) return
  try {
    const base = canonicalPath(root)
    const target = path.resolve(base, name)
    function inside(file: string) {
      const rel = path.relative(base, file)
      return !path.isAbsolute(rel) && !rel.startsWith('..') && !rel.startsWith('.studio-')
    }
    if (!inside(target)) return
    const file = canonicalPath(target)
    if (inside(file) && /\.(tex|bib|sty|cls)$/i.test(file) && fs.statSync(file, { throwIfNoEntry: false })?.isFile())
      return file
  } catch {
    return undefined
  }
}

export function latexIssues(root: string, _entry: string, logs: string[]) {
  const issues: LatexIssue[] = []
  const seen = new Set<string>()
  const counts = { error: 0, warning: 0, box: 0 }
  for (const raw of logs) {
    const text = raw.trim().slice(0, 1200)
    // TeX names a file as \input wrote it, so a sub-file may come without ".tex".
    const loc =
      text.match(/^(?:(error|warning):\s+)?(.+?\.(?:tex|sty|cls|bib)):(\d+):\s*(.+)$/i) ||
      text.match(/^(error|warning):\s+([^:]+):(\d+):\s*(.+)$/i)
    const box = /^(?:Over|Under)full \\[hv]box/.test(text)
    const warning = /^(?:warning:|(?:LaTeX|Package \S+|Class \S+) Warning:|Missing character:)/i.test(text)
    if (!loc && !box && !warning && !/^(!|error:)/i.test(text)) continue
    const severity = box ? 'box' : warning || loc?.[1]?.toLowerCase() === 'warning' ? 'warning' : 'error'
    if (counts[severity] >= 150) continue
    const number = Number(loc?.[3] || text.match(/(?:at lines?|on input line) (\d+)/)?.[1])
    const file = number && loc ? projectSource(root, loc[2]) || projectSource(root, loc[2] + '.tex') : undefined
    const message = (loc?.[4] || text).replace(/^(?:!\s*)+/, '').replace(/\.{2,}$/, '.')
    if (
      severity === 'error' &&
      !loc &&
      issues.some((issue) => issue.severity === 'error' && issue.file) &&
      (/^error: (something bad happened|the .+ engine had an unrecoverable error)/.test(text) ||
        issues.some((issue) => issue.message.replace(/\.$/, '') === message.replace(/\.$/, '')))
    )
      continue
    const key = [file, number, message].join(':')
    if (seen.has(key)) continue
    seen.add(key)
    issues.push({ severity, message, file, line: file ? number : undefined })
    counts[severity]++
  }
  const rank = { error: 0, warning: 1, box: 2 }
  return issues.sort((a, b) => rank[a.severity] - rank[b.severity]).slice(0, 150)
}

// Coordinates in a SyncTeX v1 sheet are scaled TeX points measured from the top left.
export function parseSync(root: string, data: string): SyncPoint[] {
  const inputs = new Map<number, string>()
  const field = (key: string, fallback: number) =>
    Number(data.match(new RegExp('^' + key + ':(-?\\d+)', 'm'))?.[1] ?? fallback)
  const factor = ((field('Magnification', 1000) / 1000) * 72) / (72.27 * 65536)
  const unit = field('Unit', 1),
    dx = field('X Offset', 0),
    dy = field('Y Offset', 0)
  const points: SyncPoint[] = []
  let page = 0,
    lastY = 0,
    files = 0
  for (const [row] of data.matchAll(/[^\r\n]+/g)) {
    if (row.startsWith('Input:') && ++files <= 5000) {
      const input = row.match(/^Input:(\d+):(.+)$/)
      const file = input && projectSource(root, input[2])
      if (file) inputs.set(+input[1], file)
      continue
    }
    if (row.startsWith('{')) {
      page = Number(row.slice(1))
      continue
    }
    if (row.startsWith('}')) {
      page = 0
      continue
    }
    if (!page || page < 1) continue
    const m = row.match(/^[xghkr(]([0-9]+),(\d+)(?:,\d+)?:(-?\d+),(!|-?\d+)/)
    if (!m) continue
    if (m[4] !== '!') lastY = +m[4]
    const file = inputs.get(+m[1])
    if (!file || !+m[2]) continue
    const x = (+m[3] * unit + dx) * factor,
      y = (lastY * unit + dy) * factor
    if (x < 0 || y < 0 || x > 20000 || y > 20000) continue
    const last = points.at(-1)
    if (
      last &&
      last.page === page &&
      last.file === file &&
      last.line === +m[2] &&
      y === last.y &&
      Math.abs(x - last.x) < 12
    )
      continue
    points.push({ file, page, line: +m[2], x, y })
    if (points.length >= 100000) break
  }
  return points
}

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest()
async function boundedFile(file: string) {
  const stat = await fs.lstat(file)
  if (!stat.isFile() || stat.size > 8 * 1024 * 1024) throw new Error('SyncTeX vượt giới hạn.')
  return fs.readFile(file)
}

// Keep the compressed map with a PDF fingerprint. A missing or interrupted update cannot pair different builds.
export async function saveSync(source: string, output: string, mapSource = source) {
  const compressed = await boundedFile(mapSource.replace(/\.pdf$/, '.synctex.gz'))
  const temp = source + '.sync'
  await fs.writeFile(temp, Buffer.concat([digest(await fs.readFile(source)), compressed]), { flag: 'wx' })
  await fs.rename(temp, output + '.sync')
}
export async function loadSync(root: string, output: string, pdf: Uint8Array) {
  try {
    const data = await boundedFile(output + '.sync')
    if (!digest(pdf).equals(data.subarray(0, 32))) return []
    const text = await promisify(gunzip)(data.subarray(32), { maxOutputLength: 24 * 1024 * 1024 })
    return parseSync(root, text.toString())
  } catch {
    return []
  }
}

// Keep raw diagnostics and their source locations. A hint is only supplementary.
export function latexHint(lines: string[], engine: string) {
  const text = lines
    .filter((line) => !/^Running |^Latexmk: applying rule|^Package epstopdf Warning: Shell escape/i.test(line))
    .join('\n')
  if (/fontspec.*(?:requires|either XeTeX)|requires (?:either )?XeTeX|cannot-use-pdftex/i.test(text))
    return 'Tài liệu dùng fontspec. Hãy chọn XeLaTeX hoặc LuaLaTeX.'
  const file = text.match(
    /File\s+[\x60'"]?([^'"\x60\n]{1,120}\.(?:sty|cls|bst|def))['"]?\s+not found|unable to open ["']?([^'"\n]{1,120}\.(?:sty|cls|bst|def))["']?/i
  )
  if (file)
    return (
      'Thiếu ' +
      (file[1] || file[2]) +
      '. Kiểm tra tên tệp và thư mục dự án. ' +
      (engine === 'tectonic'
        ? 'Kiểm tra mạng để tải gói hoặc thử TeX Live.'
        : 'Cài gói chứa tệp này cho bản TeX Live đã chọn.')
    )
  if (
    /fontspec error|font .{0,150}(?:cannot be found|not (?:found|loadable))|could not resolve font|failed to find font/i.test(
      text
    )
  )
    return 'Không nạp được phông chữ. Kiểm tra tên phông, tệp .otf/.ttf hoặc cài phông được yêu cầu rồi biên dịch từ đầu.'
  if (
    /(?:biber|\.bcf\b)[^\n]{0,160}(?:not found|no such file|failed|incompatible|cannot find|version mismatch|not recognized|could not|unable to|non-zero|did not succeed|error code)|(?:failed|error|cannot find|could not|unable to|please .*run)[^\n]{0,120}\bbiber\b/i.test(
      text
    ) ||
    /running .*biber[^\n]*\n(?:error: )?(?:no such file|permission denied)/i.test(lines.join('\n'))
  )
    return 'Kiểm tra Biber, phiên bản biblatex và đường dẫn .bib. Chọn TeX Live có Biber tương thích rồi biên dịch từ đầu.'
  if (/requires? (?:the )?.*shell.escape|pygmentize|latexminted|package minted error/i.test(text))
    return 'Studio tắt shell escape. Dùng listings hoặc chuẩn bị sẵn kết quả của công cụ ngoài.'
  if (/undefined control sequence/i.test(text))
    return 'Kiểm tra tên lệnh, gói khai báo lệnh và phiên bản .cls hoặc .sty mà mẫu yêu cầu.'
  const tool = text.match(
    /\b(bibtex|makeindex|makeglossaries|xindy|epstopdf|xdvipdfmx|perl|latexmk|gswin64c|gs)\b[^\n]{0,120}(?:not found|not recognized|no such file|failed|cannot find|not installed|ENOENT)/i
  )
  if (tool) return 'Kiểm tra công cụ ' + tool[1] + ' trong PATH của bản TeX Live đã chọn và xem nhật ký.'
  if (/file .{1,140} not found|I can't find file|couldn't open database file/i.test(text))
    return 'Kiểm tra đường dẫn tương đối từ thư mục gốc, tên tệp và chữ hoa, chữ thường.'
}
