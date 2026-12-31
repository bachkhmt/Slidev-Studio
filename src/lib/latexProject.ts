import { useState, useEffect, useMemo } from 'react'
import api, { type FileNode } from '../ipc-client'
import { documents } from '../state/documents'
import { documentKey } from '../state/documentStore'
import { latexIndex, type LatexIndex } from './latexIndex'

function sources(tree: FileNode[]): string[] {
  return tree.flatMap((node) =>
    node.isDirectory ? sources(node.children || []) : /\.(tex|bib)$/i.test(node.name) ? [node.path] : []
  )
}

export function useLatexProject(root: string, tree: FileNode[], file: string, content: string, entry: string) {
  const [disk, setDisk] = useState(new Map<string, LatexIndex>())
  useEffect(() => {
    if (!root) return
    let cancelled = false
    async function scan() {
      const files = sources(await api.fs.listTree(root)).slice(0, 300)
      const index = new Map<string, LatexIndex>()
      let size = 0
      for (const path of files) {
        if (cancelled || size > 12 * 1024 * 1024) break
        const data = await api.fs.readFileSafe(path).catch(() => null)
        if (!data?.content) continue
        size += data.size
        index.set(path, latexIndex(data.content, path))
      }
      if (!cancelled) setDisk(index)
    }
    const timer = setTimeout(() => void scan().catch(() => {}), 250)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [root, tree])
  return useMemo(() => {
    const result: LatexIndex = { includes: [], citations: [], labels: [], outline: [] }
    if (!root) return result
    const all = new Map(disk)
    if (file && /\.(tex|bib)$/i.test(file)) all.set(file, latexIndex(content, file))
    const byName = new Map<string, LatexIndex>()
    for (const [path, data] of all) {
      const draft = documentKey(file) === documentKey(path) ? null : documents.getDraft([path])
      const item = draft === null ? data : latexIndex(draft, path)
      byName.set(documentKey(path).normalize(), item)
      result.citations.push(...item.citations)
    }
    const visited = new Set<string>()
    function visit(relative: string) {
      const path = documentKey(root + '/' + relative).normalize()
      const current = byName.get(path)
      if (!current || visited.has(path)) return
      if (relative === entry) result.suggested = current.suggested
      visited.add(path)
      result.labels.push(...current.labels)
      let offset = 0
      for (const include of current.includes) {
        while (offset < current.outline.length && current.outline[offset].line <= include.line)
          result.outline.push(current.outline[offset++])
        visit(include.name)
      }
      for (; offset < current.outline.length; offset++) result.outline.push(current.outline[offset])
    }
    visit(entry)
    return result
  }, [root, disk, file, content, entry])
}
