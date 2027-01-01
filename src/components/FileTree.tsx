import api from '../ipc-client'
import React, { useState, useEffect, useRef } from 'react'
import {
  Folder,
  FolderOpen,
  FileCode,
  FileText,
  File,
  Image as ImageIcon,
  ChevronRight,
  ChevronDown,
  RefreshCw
} from 'lucide-react'
import { VirtualRows } from './VirtualRows'
import type { FileNode } from '../ipc-client'
import { documentKey } from '../state/documentStore'
import { documents } from '../state/documents'
import { modelCache } from '../state/modelCache'

interface FileTreeProps {
  rootPath: string
  nodes: FileNode[]
  activeFilePath?: string
  onSelectFile: (filePath: string) => void
  onRefresh: () => void
  flush: () => Promise<void>
  onRenamed: (from: string, to: string) => void
}

function getFileIcon(name: string): React.ReactNode {
  const lower = name.toLowerCase()
  if (lower.endsWith('.md')) {
    return <FileText className="w-4 h-4 text-emerald-400 shrink-0" />
  }
  if (lower.endsWith('.vue')) {
    return <FileCode className="w-4 h-4 text-emerald-500 shrink-0" />
  }
  if (lower.endsWith('.ts') || lower.endsWith('.js') || lower.endsWith('.json')) {
    return <FileCode className="w-4 h-4 text-amber-400 shrink-0" />
  }
  if (lower.endsWith('.png') || lower.endsWith('.jpg') || lower.endsWith('.svg') || lower.endsWith('.webp')) {
    return <ImageIcon className="w-4 h-4 text-purple-400 shrink-0" />
  }
  return <File className="w-4 h-4 text-slate-400 shrink-0" />
}

export const FileTree = React.memo(
  ({ rootPath, nodes, activeFilePath, onSelectFile, onRefresh, flush, onRenamed }: FileTreeProps) => {
    const [target, setTarget] = useState<FileNode | null>(null)
    const [operation, setOperation] = useState<'file' | 'folder' | 'rename' | 'trash' | null>(null)
    const [name, setName] = useState('')
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const [expanded, setExpanded] = useState<Set<string>>(new Set())
    const [children, setChildren] = useState<Record<string, FileNode[]>>({})
    const expandedRef = useRef(expanded)
    expandedRef.current = expanded
    const version = useRef(0)
    useEffect(() => {
      const requestVersion = ++version.current
      const open = [...expandedRef.current]
      if (!open.length) return
      void Promise.all(
        open.map((dir) =>
          api.fs.listDir(dir).then(
            (items) => [dir, items] as const,
            () => [dir, null] as const
          )
        )
      ).then((loaded) => {
        if (requestVersion !== version.current) return
        const removed = new Set<string>()
        const updated: Record<string, FileNode[]> = {}
        for (const [dir, items] of loaded) {
          if (items) updated[dir] = items
          else removed.add(dir)
        }
        setChildren((prev) => {
          const next = { ...prev, ...updated }
          for (const dir of removed) delete next[dir]
          return next
        })
        if (removed.size > 0) {
          setExpanded((prev) => {
            const next = new Set(prev)
            for (const dir of removed) next.delete(dir)
            return next
          })
        }
      })
    }, [nodes])
    const rows: Array<{ node: FileNode; depth: number }> = []
    const walk = (items: FileNode[], depth: number) => {
      for (const node of items) {
        rows.push({ node, depth })
        if (node.isDirectory && expanded.has(node.path)) walk(children[node.path] || [], depth + 1)
      }
    }
    walk(nodes, 0)
    const toggle = async (node: FileNode) => {
      if (!node.isDirectory) {
        onSelectFile(node.path)
        return
      }
      if (expanded.has(node.path)) {
        setExpanded((old) => {
          const next = new Set(old)
          next.delete(node.path)
          return next
        })
        return
      }
      const requestVersion = version.current
      try {
        const loaded = await api.fs.listDir(node.path)
        if (requestVersion !== version.current) return
        setChildren((old) => ({ ...old, [node.path]: loaded }))
        setExpanded((old) => new Set([...old, node.path]))
        setError('')
      } catch (error) {
        setError((error as Error).message)
      }
    }
    const onContext = (node: FileNode) => {
      setTarget(node)
      setOperation(null)
      setName(node.name)
      setError('')
    }
    const run = async () => {
      if (!target || !operation) return
      if (
        operation !== 'trash' &&
        (!name.trim() || name.length > 200 || /^[\s]|[\\/:*?"<>|\0]/.test(name) || ['.', '..'].includes(name))
      ) {
        setError('Nhập tên tệp hợp lệ')
        return
      }
      setError('')
      setBusy(true)
      try {
        await flush()
        if (operation === 'trash' || operation === 'rename') {
          const unsaved = documents.dirtyUnder(target.path)
          if (unsaved.length)
            throw new Error(
              `Còn thay đổi chưa lưu trong ${unsaved[0].split(/[\\/]/).pop()}. Hãy lưu hoặc xử lý xung đột trước.`
            )
        }
        const parent = target.path.replace(/\\/g, '/').split('/').slice(0, -1).join('/')
        const activeKey = activeFilePath ? documentKey(activeFilePath) : ''
        const targetKey = documentKey(target.path).replace(/\/$/, '')
        const matchesTarget = activeKey === targetKey || activeKey.startsWith(`${targetKey}/`)
        if (operation === 'trash') {
          await api.fs.trash(target.path)
          documents.evictPath(target.path)
          modelCache.release(target.path)
          if (matchesTarget) onSelectFile('')
        } else if (operation === 'rename') {
          const destination = `${parent}/${name.trim()}`
          await api.fs.rename(target.path, destination)
          documents.evictPath(target.path)
          modelCache.release(target.path)
          if (activeKey === targetKey) onSelectFile(destination)
          else if (activeKey.startsWith(`${targetKey}/`) && activeFilePath) {
            const normActive = activeFilePath.replace(/\\/g, '/')
            const normTarget = target.path.replace(/\\/g, '/').replace(/\/$/, '')
            onSelectFile(`${destination}${normActive.slice(normTarget.length)}`)
          }
          onRenamed(target.path, destination)
        } else
          await api.fs.create(`${target.isDirectory ? target.path : parent}/${name.trim()}`, operation === 'folder')
        setTarget(null)
        onRefresh()
      } catch (error) {
        setError((error as Error).message)
      } finally {
        setBusy(false)
      }
    }
    return (
      <div className="flex flex-col h-full bg-slate-950/70 border-r border-slate-800/80 text-slate-200">
        <div className="flex items-center justify-between px-3 py-2.5 border-b border-slate-800 text-xs font-semibold uppercase tracking-wider text-slate-400">
          <span>Tài nguyên dự án</span>
          <button
            title="Tạo tệp hoặc thư mục"
            onClick={() => onContext({ name: '', path: rootPath, isDirectory: true })}
          >
            +
          </button>
          <button
            onClick={onRefresh}
            title="Làm mới danh sách file"
            className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-200 transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>

        {target && (
          <div className="space-y-2 border-b border-slate-700 bg-slate-900 p-2 text-xs [&_button]:rounded [&_button]:border [&_button]:border-slate-700 [&_button]:px-2 [&_button]:py-1 [&_button:hover]:bg-slate-800">
            <p className="truncate" title={target.path}>
              {target.name || 'Thư mục dự án'}
            </p>
            <div className="flex flex-wrap gap-2">
              {(['file', 'folder', 'rename', 'trash'] as const)
                .filter((op) => target.path !== rootPath || ['file', 'folder'].includes(op))
                .map((op) => (
                  <button
                    key={op}
                    onClick={() => {
                      setOperation(op)
                      setName(op === 'rename' ? target.name : '')
                    }}
                  >
                    {{ file: 'Tệp mới', folder: 'Thư mục mới', rename: 'Đổi tên', trash: 'Thùng rác' }[op]}
                  </button>
                ))}
            </div>
            {operation && (
              <>
                {operation === 'trash' ? (
                  <p>Chuyển vào Thùng rác? Có thể khôi phục trong Finder/Explorer.</p>
                ) : (
                  <input
                    autoFocus
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    aria-label="Tên tệp"
                    className="w-full rounded bg-slate-800 p-1"
                  />
                )}
                <button disabled={busy} onClick={() => void run()} className="text-blue-400">
                  Xác nhận
                </button>
              </>
            )}
            <button onClick={() => void api.fs.showInFolder(target.path)}>Hiện trong thư mục</button>
            <button onClick={() => void navigator.clipboard.writeText(target.path.slice(rootPath.length + 1))}>
              Chép đường dẫn tương đối
            </button>
            <button disabled={busy} onClick={() => setTarget(null)}>
              Đóng
            </button>
            {error && (
              <p role="alert" className="text-rose-400">
                {error}
              </p>
            )}
          </div>
        )}
        {!target && error && (
          <p role="alert" className="p-2 text-xs text-rose-400">
            {error}
          </p>
        )}
        <div className="flex-1 min-h-0 p-1">
          {nodes.length === 0 ? (
            <div className="p-4 text-center text-xs text-slate-500">Không có file nào</div>
          ) : (
            <VirtualRows
              label="Tài nguyên dự án"
              items={rows}
              render={({ node, depth }) => {
                const open = expanded.has(node.path)
                return (
                  <button
                    aria-label={node.name}
                    aria-expanded={node.isDirectory ? open : undefined}
                    onClick={() => void toggle(node)}
                    onContextMenu={(event) => {
                      event.preventDefault()
                      onContext(node)
                    }}
                    title={node.path}
                    style={{ paddingLeft: depth * 14 + (node.isDirectory ? 8 : 20) }}
                    className={`flex h-7 w-full items-center gap-1.5 rounded-md pr-2 text-left text-xs select-none transition-colors ${
                      activeFilePath && documentKey(activeFilePath) === documentKey(node.path)
                        ? 'bg-blue-600/20 text-blue-400 font-semibold'
                        : 'text-slate-300 hover:bg-slate-800/60 hover:text-slate-100'
                    }`}
                  >
                    {node.isDirectory ? (
                      <>
                        {open ? (
                          <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                        )}
                        {open ? (
                          <FolderOpen className="w-4 h-4 text-amber-400 shrink-0" />
                        ) : (
                          <Folder className="w-4 h-4 text-amber-400/80 shrink-0" />
                        )}
                      </>
                    ) : (
                      getFileIcon(node.name)
                    )}
                    <span className="truncate">{node.name}</span>
                  </button>
                )
              }}
            />
          )}
        </div>
      </div>
    )
  }
)
