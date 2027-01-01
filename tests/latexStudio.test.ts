import { describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import { gzipSync } from 'node:zlib'
import { parseSync, latexIssues, loadSync, saveSync } from '../electron/services/latexTools'
import { latexIndex, completeLatex } from '../src/lib/latexIndex'
import { parseReportErrorLocation } from '../electron/services/reportManager'
import { mirrorSourceDirs } from '../electron/services/latexEngine'
import path from 'node:path'

describe('LaTeX workspace', () => {
  const root = path.resolve('electron/templates/dl-assignment-report')
  it('keeps page, file and TeX units, filters non-project paths', () => {
    const records = parseSync(
      root,
      [
        'Input:1:./1-Sample Section.tex',
        'Input:2:../outside.tex',
        'Unit:1',
        'Magnification:1000',
        '{2',
        'g1,8:4736287,9472574',
        'g2,1:100,200',
        '}2'
      ].join('\n')
    )
    expect(records).toHaveLength(1)
    expect(records[0].file).toBe(path.join(root, '1-Sample Section.tex'))
    expect(records[0].line).toBe(8)
    expect(records[0].page).toBe(2)
    expect(records[0].x).toBeCloseTo(72)
    expect(records[0].y).toBeCloseTo(144)
  })
  it('collects multiple messages and refuses navigation outside the project', () => {
    const issues = latexIssues(root, 'main.tex', [
      'error: main.tex:8: Undefined command',
      'warning: 1-Sample Section.tex:5: Reference missing',
      'error: ../x.tex:9: bad'
    ])
    expect(issues.map((x) => x.line)).toEqual([8, undefined, 5])
    expect(issues[1].file).toBeUndefined()
  })
  it('resolves a sub-file that TeX names without its extension, counting the error once', () => {
    const logs = [
      'error: 1-Sample Section:15: Undefined control sequence',
      '! Undefined control sequence.',
      'error: the XeTeX engine had an unrecoverable error'
    ]
    const issues = latexIssues(root, 'main.tex', logs)
    expect(issues).toHaveLength(1)
    expect(issues[0].file).toBe(path.join(root, '1-Sample Section.tex'))
    expect(issues[0].line).toBe(15)
    expect(parseReportErrorLocation(logs.slice(0, 1), root, 'main.tex')?.file).toBe(
      path.join(root, '1-Sample Section.tex')
    )
  })
  it('does not repeat a missing package error with doubled marks', () => {
    const issues = latexIssues(root, 'main.tex', [
      "error: main.tex:3: LaTeX Error: File `x.sty' not found.",
      "! ! LaTeX Error: File `x.sty' not found.."
    ])
    expect(issues).toHaveLength(1)
  })
  it('keeps errors ahead of a long warning list', () => {
    const warnings = Array.from({ length: 200 }, (_, i) => 'warning: package ' + i)
    const issues = latexIssues(root, 'main.tex', [...warnings, 'error: main.tex:10: Undefined command'])
    expect(issues).toHaveLength(150)
    expect(issues[0].line).toBe(10)
  })
  it('rejects stale or damaged SyncTeX maps', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-sync-'))
    try {
      const pdf = Buffer.from('%PDF-sample')
      const source = path.join(dir, 'job.pdf'),
        output = path.join(dir, 'main.pdf')
      await fs.writeFile(source, pdf)
      await fs.writeFile(path.join(dir, 'job.synctex.gz'), gzipSync('Input:1:main.tex\n{2\ng1,9:4736287,9472574\n}2'))
      await saveSync(source, output)
      expect(await loadSync(root, output, pdf)).toHaveLength(1)
      expect(await loadSync(root, output, Buffer.from('other'))).toEqual([])
      await fs.writeFile(output + '.sync', 'bad map')
      expect(await loadSync(root, output, pdf)).toEqual([])
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })
  it('completes citations, references and environments without indexing comments', () => {
    const index = latexIndex('\\section{Kết quả}\n% \\label{omit}\n\\label{ok}', 'main.tex')
    const bib = latexIndex('@article{paper, title={Article}}', 'references.bib')
    expect(index.labels).toEqual(['ok'])
    expect(index.outline[0].title).toBe('Kết quả')
    expect(completeLatex('\\cite{a, pa', bib).items[0].label).toBe('paper')
    expect(completeLatex('\\ref{o', index).items[0].label).toBe('ok')
    expect(completeLatex('\\begin{ite', index).items.some((x) => x.insert.includes('end{itemize}'))).toBe(true)
  })
  it('treats a percent after a LaTeX line break as a real comment', () => {
    const index = latexIndex('a \\\\% \\label{omit}\n50\\% \\label{ok}\nb \\\\\\% \\label{also}', 'main.tex')
    expect(index.labels).toEqual(['ok', 'also'])
    expect(completeLatex('a \\\\% \\re', index).items).toEqual([])
    expect(completeLatex('50\\% \\re', index).items.length).toBeGreaterThan(0)
  })
  it('mirrors source folders for TeX Live aux files and skips hidden ones', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-mirror-'))
    try {
      const source = path.join(dir, 'project'),
        out = path.join(source, '.studio', 'job')
      await fs.mkdir(path.join(source, 'chapters', 'deep'), { recursive: true })
      await fs.mkdir(path.join(source, 'node_modules', 'x'), { recursive: true })
      await fs.mkdir(out, { recursive: true })
      await mirrorSourceDirs(source, out)
      expect((await fs.readdir(out)).sort()).toEqual(['chapters'])
      expect((await fs.stat(path.join(out, 'chapters', 'deep'))).isDirectory()).toBe(true)
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })
})
