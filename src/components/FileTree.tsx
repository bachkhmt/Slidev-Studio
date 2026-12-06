import api from '../ipc-client'
import React, { useState, useEffect } from 'react'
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
import type { FileNode } from '../ipc-client'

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

const TreeNode: React.FC<{
  node: FileNode
  version: FileNode[]
  onContext: (node: FileNode) => void
  depth?: number
  activeFilePath?: string
  onSelectFile: (filePath: string) => void
}> = ({ node, version, onContext, depth = 0, activeFilePath, onSelectFile }) => {
  const [isOpen, setIsOpen] = useState(false)
  const [children, setChildren] = useState<FileNode[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    if (!node.isDirectory || !isOpen) return
    let cancelled = false
    void api.fs
      .listDir(node.path)
      .then((value) => {
        if (!cancelled) {
          setChildren(value)
          setError('')
        }
      })
      .catch((error) => {
        if (!cancelled) setError(error.message)
      })
    return () => {
      cancelled = true
    }
  }, [node.path, node.isDirectory, isOpen, version])

  if (node.isDirectory) {
    return (
      <div>
        <div
          onContextMenu={(event) => {
            event.preventDefault()
            onContext(node)
          }}
          onClick={() => setIsOpen(!isOpen)}
          style={{ paddingLeft: `${depth * 14 + 8}px` }}
          className="flex items-center gap-1.5 py-1.5 pr-2 rounded-md hover:bg-slate-800/70 text-slate-300 hover:text-slate-100 cursor-pointer text-xs select-none transition-colors"
        >
          {isOpen ? (
            <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          )}
          {isOpen ? (
            <FolderOpen className="w-4 h-4 text-amber-400 shrink-0" />
          ) : (
            <Folder className="w-4 h-4 text-amber-400/80 shrink-0" />
          )}
          <span className="truncate font-medium">{node.name}</span>
        </div>

        {error && <p className="px-2 text-xs text-rose-400">{error}</p>}
        {isOpen && (
          <div>
            {children.map((child) => (
              <TreeNode
                key={child.path}
                node={child}
                depth={depth + 1}
                activeFilePath={activeFilePath}
                onSelectFile={onSelectFile}
                version={version}
                onContext={onContext}
              />
            ))}
          </div>
        )}
      </div>
    )
  }

  const isActive = activeFilePath === node.path

  return (
    <div
      onContextMenu={(event) => {
        event.preventDefault()
        onContext(node)
      }}
      onClick={() => onSelectFile(node.path)}
      style={{ paddingLeft: `${depth * 14 + 20}px` }}
      className={`flex items-center gap-2 py-1.5 pr-2 rounded-md cursor-pointer text-xs select-none transition-colors ${
        isActive
          ? 'bg-blue-600/20 text-blue-400 font-semibold border-l-2 border-blue-500'
          : 'text-slate-300 hover:bg-slate-800/60 hover:text-slate-100'
      }`}
      title={node.path}
    >
      {getFileIcon(node.name)}
      <span className="truncate">{node.name}</span>
    </div>
  )
}

export const FileTree = React.memo(
  ({ rootPath, nodes, activeFilePath, onSelectFile, onRefresh, flush, onRenamed }: FileTreeProps) => {
    const [target, setTarget] = useState<FileNode | null>(null)
    const [operation, setOperation] = useState<'file' | 'folder' | 'rename' | 'trash' | null>(null)
    const [name, setName] = useState('')
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const onContext = (node: FileNode) => {
      setTarget(node)
      setOperation(null)
      setName(node.name)
      setError('')
    }
    const version = nodes
    const run = async () => {
      if (!target || !operation) return
      if (
        operation !== 'trash' &&
        (!name.trim() || name.length > 200 || /^[\s]|[\\/:*?"<>|\0]/.test(name) || ['.', '..'].includes(name))
      ) {
        setError('Nhập tên tệp hợp lệ')
        return
      }
      setBusy(true)
      try {
        await flush()
        const parent = target.path.replace(/\\/g, '/').split('/').slice(0, -1).join('/')
        if (operation === 'trash') {
          await api.fs.trash(target.path)
          if (activeFilePath === target.path || activeFilePath?.startsWith(`${target.path}/`)) onSelectFile('')
        } else if (operation === 'rename') {
          const destination = `${parent}/${name.trim()}`
          await api.fs.rename(target.path, destination)
          if (activeFilePath === target.path) onSelectFile(destination)
          else if (activeFilePath?.startsWith(`${target.path}/`))
            onSelectFile(`${destination}${activeFilePath.slice(target.path.length)}`)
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
          <div className="space-y-2 border-b border-slate-700 p-2 text-xs">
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
        <div className="flex-1 overflow-y-auto p-1 space-y-0.5">
          {nodes.length === 0 ? (
            <div className="p-4 text-center text-xs text-slate-500">Không có file nào</div>
          ) : (
            nodes.map((node) => (
              <TreeNode
                key={node.path}
                node={node}
                activeFilePath={activeFilePath}
                onSelectFile={onSelectFile}
                version={version}
                onContext={onContext}
              />
            ))
          )}
        </div>
      </div>
    )
  }
)
