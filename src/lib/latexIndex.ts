import type { LatexEngine } from '../../shared/reports'

function suggestedEngine(source: string): LatexEngine | undefined {
  const head = source.slice(0, 65536).split(/\\begin\s*\{document\}/)[0]
  const directive = head.match(/^\s*%\s*!TeX\s+(?:TS-)?program\s*=\s*(pdflatex|xelatex|lualatex|tectonic)\b/im)
  if (directive) return directive[1].toLowerCase() as LatexEngine
  const code = head.replace(/%.*/g, '')
  if (/\\directlua\b|\\usepackage(?:\[[^\]]*\])?\{[^}]*\b(?:luacode|luatexja|luaotfload)\b/.test(code))
    return 'lualatex'
  if (/\\XeTeX|\\usepackage(?:\[[^\]]*\])?\{[^}]*\b(?:xeCJK|xltxtra)\b/.test(code)) return 'xelatex'
  if (/\\if(?:PDF|Lua|Xe)TeX/i.test(code)) return
  if (/\\setmainfont|\\usepackage(?:\[[^\]]*\])?\{[^}]*\b(?:fontspec|unicode-math|polyglossia)\b/.test(code))
    return 'xelatex'
  if (
    /\\documentclass(?:\[[^\]]*\])?\{(?:IEEEtran|acmart|elsarticle|sn-jnl)\}|\\usepackage(?:\[[^\]]*\])?\{[^}]*\b(?:inputenc|fontenc|biblatex)\b/.test(
      code
    )
  )
    return 'pdflatex'
}

export interface LatexIndex {
  suggested?: LatexEngine
  includes: { name: string; line: number }[]
  labels: string[]
  citations: string[]
  outline: { file: string; line: number; level: number; title: string }[]
}
export function latexIndex(text: string, file: string): LatexIndex {
  const result: LatexIndex = { includes: [], labels: [], citations: [], outline: [] }
  const levels = ['part', 'chapter', 'section', 'subsection', 'subsubsection', 'paragraph']
  let literal = false
  if (/\.tex$/i.test(file)) result.suggested = suggestedEngine(text)
  const bib = /\.bib$/i.test(file)
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.replace(/(?<!\\)((?:\\\\)*)%.*/, '$1')
    if (bib) {
      const key = line.match(/^\s*@(?!comment\b|string\b|preamble\b)\w+\s*[{(]\s*([^,\s]+)\s*,/i)
      if (key) result.citations.push(key[1])
      return
    }
    if (/\\begin\{(verbatim\*?|lstlisting|minted|comment)\}/.test(line)) literal = true
    if (literal) {
      if (/\\end\{(verbatim\*?|lstlisting|minted|comment)\}/.test(line)) literal = false
      return
    }
    for (const match of line.matchAll(/\\(?:input|include|subfile)\s*\{([^{}]+)\}/g)) {
      const name = match[1]
        .trim()
        .replace(/^"|"$/g, '')
        .replace(/^(?:\.\/)+/, '')
      result.includes.push({ name: /\.tex$/i.test(name) ? name : name + '.tex', line: i + 1 })
    }
    for (const m of line.matchAll(
      /\\(part|chapter|section|subsection|subsubsection|paragraph)\*?(?:\[[^\]]*\])?\s*\{((?:[^{}]|\{[^{}]*\})+)\}/g
    ))
      result.outline.push({ file, line: i + 1, level: levels.indexOf(m[1]), title: m[2] })
    for (const m of line.matchAll(/\\(label|bibitem)(?:\[[^\]]*\])?\s*\{([^{}]+)\}/g))
      result[m[1] === 'label' ? 'labels' : 'citations'].push(m[2])
  })
  return result
}
const commands =
  'section subsection subsubsection chapter paragraph textbf textit emph underline footnote caption label ref eqref pageref autoref cite citep citet textcite parencite includegraphics input include usepackage documentclass bibliography bibliographystyle addbibresource url title author date sqrt mathbf mathrm mathbb mathcal text'.split(
    ' '
  )
const simple =
  'item centering newpage clearpage hline linewidth textwidth tableofcontents maketitle printbibliography noindent par LaTeX alpha beta gamma delta theta lambda pi sigma omega times cdot leq geq infty sum int partial rightarrow'.split(
    ' '
  )
const environments =
  'document itemize enumerate description equation equation* align align* gather figure table tabular center abstract proof theorem lemma cases matrix pmatrix bmatrix minipage quote verbatim frame'.split(
    ' '
  )
type Item = { label: string; insert: string; snippet?: boolean }
export function completeLatex(before: string, index: LatexIndex): { length: number; items: Item[] } {
  const empty = { length: 0, items: [] as Item[] }
  if (/(?<!\\)(?:\\\\)*%/.test(before)) return empty
  const arg = before.match(/\\([A-Za-z]+)\*?(?:\[[^\]]*\]){0,2}\{([^{}]*)$/)
  if (arg) {
    const type = arg[1].toLowerCase()
    const prefix = arg[2].split(',').pop()!.trimStart()
    if (type === 'begin' || type === 'end') {
      return {
        length: prefix.length,
        items: environments
          .filter((name) => name.startsWith(prefix))
          .map((name) => ({
            label: name,
            snippet: true,
            insert:
              type === 'end'
                ? name + '}'
                : name +
                  '}\n\t' +
                  (['enumerate', 'itemize'].includes(name) ? '\\\\item ' : '') +
                  '$0\n\\\\end{' +
                  name +
                  '}'
          }))
      }
    }
    const values = /cite[a-z]*$/.test(type) ? index.citations : /ref$/.test(type) ? index.labels : []
    return {
      length: prefix.length,
      items: [...new Set(values)]
        .filter((value) => value.toLowerCase().startsWith(prefix.toLowerCase()))
        .map((value) => ({ label: value, insert: value }))
    }
  }
  const cmd = before.match(/\\([a-zA-Z]*)$/)
  if (!cmd) return empty
  const items: Item[] = [
    { label: 'begin', insert: 'begin{${1:equation}}\n\t$0\n\\\\end{$1}', snippet: true },
    { label: 'frac', insert: 'frac{$1}{$2}$0', snippet: true },
    { label: 'href', insert: 'href{$1}{$2}$0', snippet: true },
    ...commands.map((label) => ({ label, insert: label + '{$1}$0', snippet: true })),
    ...simple.map((label) => ({ label, insert: label }))
  ]
  return { length: cmd[1].length, items: items.filter((item) => item.label.startsWith(cmd[1])) }
}
