import fs from 'node:fs/promises'
import path from 'node:path'
import { CASES } from './cases'
import { comparePdfs, type Finding } from './compare'
import type { GeneratedCase } from './generate'
import { readPdf } from './model'
import { writeReport, type CheckedCase } from './report'

const failure = (message: string): Finding => ({ level: 'error', page: 1, kind: 'build', message })

// Every planned case needs a readable PDF; anything missing counts as a failure.
export async function checkCases(run: string, references: string): Promise<CheckedCase[]> {
  const results: GeneratedCase[] = JSON.parse(await fs.readFile(path.join(run, 'results.json'), 'utf8'))
  const checked: CheckedCase[] = []
  for (const item of CASES) {
    const result = results.find((other) => other.id === item.id)
    const reference = item.reference && path.join(references, item.reference)
    const findings: Finding[] = []
    if (!result) findings.push(failure('không có kết quả biên dịch'))
    else if (result.error || !result.pdf) findings.push(failure(result.error || 'không tạo được PDF'))
    let pdf = result?.pdf
    const model =
      pdf &&
      (await readPdf(pdf).catch((error) => {
        findings.push(failure(`không đọc được PDF: ${error instanceof Error ? error.message : error}`))
        pdf = undefined
      }))
    if (model) {
      if (!model.pages.some((page) => page.lines.length)) findings.push(failure('PDF không có chữ'))
      else {
        if (reference) findings.push(...comparePdfs(await readPdf(reference), model, item.tolerance))
        findings.push(...item.inspect(model))
      }
    }
    checked.push({ id: item.id, template: item.template, name: item.name, findings, pdf, reference })
  }
  return checked
}

export async function main(run: string, references: string): Promise<boolean> {
  const checked = await checkCases(run, references)
  const shown = 6
  for (const template of new Set(checked.map((item) => item.template))) {
    const cases = checked.filter((item) => item.template === template)
    const count = (level: Finding['level'], items = cases) =>
      items.flatMap((item) => item.findings).filter((finding) => finding.level === level).length
    console.log(
      `\n${template}: ${count('error') ? 'KHÔNG ĐẠT' : 'ĐẠT'} (${count('error')} lỗi, ${count('warning')} cảnh báo)`
    )
    for (const item of cases) {
      const errors = item.findings.filter((finding) => finding.level === 'error')
      console.log(`  ${errors.length ? '✗' : '✓'} ${item.name}${errors.length ? `: ${errors.length} lỗi` : ''}`)
      for (const finding of errors.slice(0, shown)) console.log(`      Trang ${finding.page}: ${finding.message}`)
      if (errors.length > shown) console.log(`      … và ${errors.length - shown} lỗi khác trong báo cáo`)
    }
  }
  console.log(`\nBáo cáo: ${path.relative(process.cwd(), await writeReport(path.dirname(run), checked))}`)
  return checked.every((item) => item.findings.every((finding) => finding.level !== 'error'))
}
