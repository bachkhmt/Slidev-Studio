import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import { Download, Loader2, Play, Settings, Square, Terminal, Wrench } from 'lucide-react'
import api from '../ipc-client'
import { WorkspaceTabs } from '../components/WorkspaceTabs'
import { FileTree } from '../components/FileTree'
import { PdfPreview } from '../components/PdfPreview'
import { McpConnectButton } from '../components/McpConnectButton'
import type { EditorPaneHandle } from '../components/EditorPane'
import { useFileTree } from '../hooks/useFileTree'
import { documents } from '../state/documents'
import { documentKey } from '../state/documentStore'
import { useSettings } from '../settings/SettingsContext'
import { LatexOutline, LatexLog } from '../components/LatexPanels'
import { useLatexProject } from '../lib/latexProject'
import { ArrowRight, FileText } from 'lucide-react'
import type { CompilerInfo, ReportSnapshot, LatexEngine, SyncPoint } from '../../shared/reports'
import type { ProjectWorkspaceProps } from './ProjectWorkspace'

const EditorPane = React.lazy(() =>
  import('../components/EditorPane').then((module) => ({ default: module.EditorPane }))
)

const engineNames = { tectonic: 'Tectonic', pdflatex: 'pdfLaTeX', xelatex: 'XeLaTeX', lualatex: 'LuaLaTeX' }
const emptyDocument = {
  path: '',
  content: '',
  revision: 0,
  savedRevision: 0,
  diskVersion: 0,
  loading: false,
  saving: false
}
export function ReportWorkspace(props: ProjectWorkspaceProps) {
  const tab = props.openTabs.find((item) => item.project.id === props.activeTabId) || props.openTabs[0]
  const { project } = tab
  const isMarkdown = project.kind === 'markdown-report'
  const usesPandoc = isMarkdown && project.reportRenderer === 'pandoc-latex'
  const needsTectonic = !isMarkdown || usesPandoc
  const { settings, effectiveThemeId } = useSettings()
  const { fileTree: tree, refreshFileTree: refreshTree } = useFileTree(project.path, () => {})
  const [snapshot, setSnapshot] = useState<ReportSnapshot>({ projectId: project.id, state: 'idle', logs: [] })
  const [statusLoaded, setStatusLoaded] = useState(false)
  const [pdfChecked, setPdfChecked] = useState(false)
  const [hasCompiledPdf, setHasCompiledPdf] = useState(false)
  const [compiler, setCompiler] = useState<CompilerInfo>({ available: !needsTectonic })
  const [checking, setChecking] = useState(needsTectonic)
  const [installing, setInstalling] = useState(false)
  const [actionBusy, setActionBusy] = useState(false)
  const [pdf, setPdf] = useState<Uint8Array | null>(null)
  const [reference, setReference] = useState(false)
  const [message, setMessage] = useState('')
  const [actionError, setActionError] = useState('')
  const [consoleOpen, setConsoleOpen] = useState(false)
  const engineKey = 'latex-engine-' + project.id
  const versionKey = 'latex-installation-' + project.id
  const [installation, setInstallation] = useState(() => localStorage.getItem(versionKey) || '')
  const [engine, setEngine] = useState<LatexEngine>(() => {
    const saved = localStorage.getItem(engineKey)
    return !isMarkdown && saved && Object.keys(engineNames).includes(saved) ? (saved as LatexEngine) : 'tectonic'
  })
  const versions = compiler.installations || []
  const live = installation ? versions.find((v) => v.id === installation) : versions[0]
  const systemEngines = live?.engines ?? []
  const [points, setPoints] = useState<SyncPoint[]>([])
  const [target, setTarget] = useState<SyncPoint>()
  const [autoCompile, setAutoCompile] = useState(() =>
    isMarkdown ? !usesPandoc : localStorage.getItem('latex-auto-' + project.id) === 'yes'
  )
  const available = engine === 'tectonic' ? compiler.available : systemEngines.includes(engine)
  const editorRef = useRef<EditorPaneHandle>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const initialPreview = useRef(false)
  const mounted = useRef(true)
  const action = useRef(false)
  // Per-file record of last compiled revision/diskVersion so manual compiles never trigger duplicate
  // auto-compiles and browsing between already-saved files never triggers spurious compiles.
  const compiledRevisionsRef = useRef(new Map<string, string>())
  const activeDocument = useSyncExternalStore(
    useCallback(
      (listener) => (tab.activeFilePath ? documents.subscribe(tab.activeFilePath, listener) : () => {}),
      [tab.activeFilePath]
    ),
    useCallback(() => (tab.activeFilePath ? documents.get(tab.activeFilePath) : emptyDocument), [tab.activeFilePath])
  )
  const index = useLatexProject(
    isMarkdown ? '' : project.path,
    tree,
    tab.activeFilePath,
    activeDocument.content,
    tab.activeEntryFile
  )
  const busy = actionBusy || snapshot.state === 'compiling'
  useEffect(() => {
    mounted.current = true
    setStatusLoaded(false)
    // Issues and the error line belong to one main file; drop them when it changes.
    setSnapshot((old) =>
      !old.entry || old.entry === tab.activeEntryFile ? old : { projectId: project.id, state: 'idle', logs: [] }
    )
    void api.reports
      .status(project.id)
      .then((state) => {
        if (mounted.current) {
          if (!state.entry || state.entry === tab.activeEntryFile) setSnapshot(state)
          setStatusLoaded(true)
        }
      })
      .catch((error) => {
        if (mounted.current) {
          setActionError(error.message)
          setStatusLoaded(true)
        }
      })
    if (needsTectonic)
      void api.reports
        .compiler()
        .then((info) => {
          if (mounted.current) {
            setCompiler(info)
          }
        })
        .catch((error) => {
          if (mounted.current) setActionError(error.message)
        })
        .finally(() => {
          if (mounted.current) setChecking(false)
        })
    const unsubscribe = api.reports.onChange((state) => {
      if (state.projectId === project.id && mounted.current && (!state.entry || state.entry === tab.activeEntryFile))
        setSnapshot(state)
    })
    return () => {
      mounted.current = false
      unsubscribe()
    }
  }, [project.id, needsTectonic, tab.activeEntryFile, isMarkdown, engineKey])
  useEffect(() => {
    let active = true
    void (async () => {
      const preview = isMarkdown ? null : await api.reports.latexPreview(project.id, tab.activeEntryFile)
      let data = preview ? preview.pdf : await api.reports.readPdf(project.id, tab.activeEntryFile)
      const isReference = !data
      if (!data && (isMarkdown || tab.activeEntryFile === 'main.tex'))
        data = await api.reports.readPdf(project.id, tab.activeEntryFile, true)
      if (active) {
        setPdf(data)
        setPoints(preview?.points || [])
        setTarget(undefined)
        setHasCompiledPdf(!isReference)
        setReference(isReference && !!data)
        setPdfChecked(true)
      }
    })().catch((error) => {
      if (active) {
        setActionError(error.message)
        setPdfChecked(true)
      }
    })
    return () => {
      active = false
    }
  }, [project.id, tab.activeEntryFile, snapshot.compiledAt, isMarkdown])

  const recordActiveRevision = useCallback(() => {
    if (!tab.activeFilePath) return
    const snap = documents.get(tab.activeFilePath)
    compiledRevisionsRef.current.set(documentKey(tab.activeFilePath), `${snap.savedRevision}:${snap.diskVersion || 0}`)
  }, [tab.activeFilePath])

  const compile = useCallback(
    async (flush = true, clean = false) => {
      if (action.current) return null
      action.current = true
      setActionBusy(true)
      setActionError('')
      setMessage('')
      try {
        if (flush) {
          await documents.flushProject(project.path)
          recordActiveRevision()
        }
        const state = await api.reports.compile(
          project.id,
          tab.activeEntryFile,
          !flush,
          engine,
          engine === 'tectonic' ? undefined : { installation: live?.id, clean }
        )
        if (mounted.current) {
          setSnapshot(state)
          if (state.state === 'error') setConsoleOpen(true)
        }
        return state
      } catch (error: any) {
        if (mounted.current)
          setActionError(error.message.replace(/^Error invoking remote method 'reports:compile': Error:\s*/, ''))
        return null
      } finally {
        action.current = false
        if (mounted.current) setActionBusy(false)
      }
    },
    [project.id, project.path, tab.activeEntryFile, recordActiveRevision, engine, live?.id]
  )
  useEffect(() => {
    if (isMarkdown || props.visible === false) return
    function key(event: KeyboardEvent) {
      const inside = event.target === document.body || rootRef.current?.contains(event.target as Node)
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.isComposing && inside) {
        event.preventDefault()
        event.stopPropagation()
        if (!event.repeat && !busy && available) void compile()
      }
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [compile, busy, available, isMarkdown, props.visible])
  // Only trigger an automatic initial Markdown preview build after confirming status is idle and no compiled PDF exists yet.
  useEffect(() => {
    if (
      !isMarkdown ||
      usesPandoc ||
      props.visible === false ||
      activeDocument.loading ||
      !statusLoaded ||
      !pdfChecked ||
      initialPreview.current
    )
      return
    initialPreview.current = true
    recordActiveRevision()
    if (!hasCompiledPdf && snapshot.state === 'idle') void compile(false)
  }, [
    isMarkdown,
    usesPandoc,
    props.visible,
    activeDocument.loading,
    statusLoaded,
    pdfChecked,
    hasCompiledPdf,
    snapshot.state,
    compile,
    recordActiveRevision
  ])
  useEffect(() => {
    if (
      props.visible === false ||
      usesPandoc ||
      !autoCompile ||
      engine !== 'tectonic' ||
      busy ||
      !compiler.available ||
      !tab.activeFilePath ||
      activeDocument.loading ||
      activeDocument.revision !== activeDocument.savedRevision
    )
      return
    const key = documentKey(tab.activeFilePath)
    const token = `${activeDocument.savedRevision}:${activeDocument.diskVersion || 0}`
    const previous = compiledRevisionsRef.current.get(key)
    // First time seeing this file while already saved (e.g. clicking between files): baseline it without recompiling.
    if (previous === undefined) {
      compiledRevisionsRef.current.set(key, token)
      return
    }
    if (previous === token) return
    const timer = setTimeout(
      () => {
        compiledRevisionsRef.current.set(key, token)
        void compile(false)
      },
      isMarkdown ? 250 : 1200
    )
    return () => clearTimeout(timer)
  }, [
    props.visible,
    usesPandoc,
    autoCompile,
    engine,
    busy,
    compiler.available,
    activeDocument,
    tab.activeFilePath,
    compile,
    isMarkdown
  ])
  const install = async () => {
    setInstalling(true)
    setActionError('')
    try {
      const info = await api.reports.installCompiler()
      if (mounted.current) {
        setCompiler((prev) => ({ ...prev, ...info }))
        setMessage(
          isMarkdown
            ? 'Đã cài Tectonic. Bấm Lưu & cập nhật PDF để tạo bản mới.'
            : 'Đã cài bộ biên dịch. Bấm Lưu & biên dịch để tạo PDF của bạn.'
        )
      }
    } catch (error: any) {
      if (mounted.current) setActionError(error.message)
    } finally {
      if (mounted.current) setInstalling(false)
    }
  }
  const exportPdf = async () => {
    const result = await compile()
    if (result?.state !== 'ready' || !mounted.current) return
    action.current = true
    setActionBusy(true)
    try {
      const output = await api.reports.exportPdf(project.id, tab.activeEntryFile)
      if (output && mounted.current) setMessage(`Đã lưu PDF: ${output}`)
    } catch (error: any) {
      if (mounted.current) setActionError(error.message)
    } finally {
      action.current = false
      if (mounted.current) setActionBusy(false)
    }
  }
  const selectFile = (file: string) => {
    if (!file) {
      setMessage('')
      props.onUpdateTab(project.id, { activeFilePath: '' })
      return
    }
    if (!/\.(tex|bib|sty|cls|txt|md|json|ya?ml|csv|toml)$/i.test(file) && !/\.gitignore$/i.test(file)) {
      setMessage(
        `File ảnh/PDF được giữ nguyên. Chọn file ${isMarkdown ? '.md' : '.tex'} để chỉnh sửa nội dung báo cáo.`
      )
      return
    }
    setMessage('')
    props.onUpdateTab(project.id, { activeFilePath: file })
  }
  const handleRenamed = (from: string, to: string) => {
    void refreshTree()
    const normRoot = `${project.path.replace(/\\/g, '/').replace(/\/$/, '')}/`
    const normFrom = from.replace(/\\/g, '/')
    const normTo = to.replace(/\\/g, '/')
    const fromRel = normFrom.startsWith(normRoot)
      ? normFrom.slice(normRoot.length)
      : from.slice(project.path.length + 1)
    const toRel = normTo.startsWith(normRoot) ? normTo.slice(normRoot.length) : to.slice(project.path.length + 1)
    if (project.entryFiles.includes(fromRel) || tab.activeEntryFile === fromRel) {
      void api.projects.list().then((projects) => {
        const updated = projects.find((item) => item.id === project.id)
        if (updated && mounted.current) {
          props.onUpdateTab(project.id, {
            project: updated,
            activeEntryFile: tab.activeEntryFile === fromRel ? toRel : tab.activeEntryFile
          })
        }
      })
    }
  }
  const jump = (file: string, line: number) =>
    editorRef.current?.reveal({ file, line, column: 1, length: 0, confidence: 'exact' })
  const changeEntry = async (name: string) => {
    if (busy || action.current || name === tab.activeEntryFile) return
    const file = tree.find((node) => node.name === name && !node.isDirectory)
    if (!file) return
    action.current = true
    setActionBusy(true)
    try {
      await documents.flushProject(project.path)
      const updated = await api.projects.updateProject(project.id, { entryFiles: [name] })
      if (updated?.entryFiles[0] !== name) throw new Error('Không thể đổi tệp chính.')
      props.onUpdateTab(project.id, { project: updated, activeEntryFile: name, activeFilePath: file.path })
    } catch (error) {
      setActionError((error as Error).message)
    } finally {
      action.current = false
      setActionBusy(false)
    }
  }
  const fromPdf = (page: number, x: number, y: number) => {
    let best: SyncPoint | undefined,
      distance = Infinity
    for (const p of points) {
      if (p.page !== page) continue
      const score = Math.abs(p.y - y - 4) + Math.abs(p.x - x) * 0.045
      if (score < distance) {
        best = p
        distance = score
      }
    }
    if (best) jump(best.file, best.line)
    else setMessage('Trang này không có vị trí mã nguồn.')
  }
  const toPdf = () => {
    const line = editorRef.current?.cursorLine?.() || 1
    let best: SyncPoint | undefined
    for (const p of points) {
      if (documentKey(p.file).normalize() !== documentKey(tab.activeFilePath).normalize()) continue
      if (!best || Math.abs(line - p.line) < Math.abs(line - best.line)) best = p
      if (p.line === line) break
    }
    if (best) {
      setTarget({ ...best })
      setMessage('')
    } else setMessage('Không tìm thấy vị trí của tệp này trong bản PDF đã biên dịch.')
  }
  const gotoReportError = () => {
    const loc = snapshot.errorLocation
    if (!loc) return
    editorRef.current?.reveal({
      file: loc.file,
      line: loc.line,
      column: 1,
      length: 0,
      confidence: 'exact'
    })
  }
  return (
    <div
      ref={rootRef}
      className="flex h-full min-h-0 flex-col overflow-hidden bg-[var(--chrome-bg,var(--app-surface,#0f172a))] text-slate-100"
    >
      <WorkspaceTabs
        tabs={props.openTabs}
        activeId={project.id}
        onSelect={props.onSelectTab}
        onClose={props.onCloseTab}
        onHome={props.onGoHome}
      />
      {/* Inset Rounded Full-Bleed Report Workspace Shell (§2) */}
      <div className="mx-2 mb-2 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-950">
        <header className="app-chrome flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-900/90 px-4 py-3 text-xs">
          <div>
            <h1 className="text-sm font-semibold">{project.name}</h1>
            {isMarkdown && <span className="text-slate-400">Báo cáo Markdown · {tab.activeEntryFile} · A4 / PDF</span>}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {!usesPandoc && engine === 'tectonic' && (
              <label className="flex items-center gap-2 text-slate-300">
                <input
                  type="checkbox"
                  checked={autoCompile}
                  onChange={(event) => {
                    setAutoCompile(event.target.checked)
                    if (!isMarkdown)
                      localStorage.setItem('latex-auto-' + project.id, event.target.checked ? 'yes' : 'no')
                  }}
                />
                {isMarkdown ? 'Tự cập nhật khi lưu' : 'Biên dịch khi lưu'}
              </label>
            )}
            <button
              disabled={busy || installing || !available}
              title={isMarkdown ? undefined : 'Biên dịch (⌘/Ctrl + Enter)'}
              onClick={() => void compile()}
              className={
                'flex items-center gap-2 rounded-lg px-3 py-2 font-medium text-white disabled:opacity-40 ' +
                (isMarkdown ? 'bg-blue-600' : 'bg-emerald-700 hover:bg-emerald-600')
              }
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
              {isMarkdown ? 'Lưu & cập nhật PDF' : 'Lưu & biên dịch'}
            </button>
            <McpConnectButton />
            {snapshot.state === 'compiling' && (
              <button
                onClick={() => void api.reports.cancel(project.id).catch((error) => setActionError(error.message))}
                className="flex items-center gap-1 text-rose-300"
              >
                <Square className="h-3 w-3" />
                {isMarkdown ? 'Hủy cập nhật' : 'Hủy biên dịch'}
              </button>
            )}
            <button
              disabled={busy || installing || !available}
              onClick={() => void exportPdf()}
              className="flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 disabled:opacity-40"
            >
              <Download className="h-4 w-4" />
              Xuất PDF
            </button>
            <button title="Nhật ký biên dịch" onClick={() => setConsoleOpen((open) => !open)}>
              <Terminal className="inline h-4 w-4" />{' '}
              {!!snapshot.issues?.length && <span className="ml-1 text-amber-400">{snapshot.issues.length}</span>}
            </button>
            <button title="Cài đặt" onClick={props.onOpenSettings}>
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </header>
        {!isMarkdown && (
          <div className="app-chrome flex flex-wrap items-center gap-x-5 gap-y-1.5 border-b border-slate-700 px-4 py-2 text-xs">
            <label className="flex items-center gap-2">
              <FileText size={14} /> Tệp chính
              <select
                aria-label="Tệp chính"
                disabled={busy}
                value={tab.activeEntryFile}
                className="max-w-48 rounded border border-slate-700 bg-slate-800 px-2 py-1"
                onChange={(event) => void changeEntry(event.target.value)}
              >
                {[
                  ...new Set([
                    tab.activeEntryFile,
                    ...tree
                      .filter(
                        (node) =>
                          !node.isDirectory && /^[^\\/-][^\\/]*\.tex$/.test(node.name) && !node.name.includes('..')
                      )
                      .map((node) => node.name)
                  ])
                ].map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2">
              Bộ biên dịch
              <select
                aria-label="Bộ biên dịch"
                value={engine}
                disabled={busy || checking || installing}
                className="max-w-36 rounded border border-slate-700 bg-slate-800 px-2 py-1"
                onChange={(event) => {
                  const value = event.target.value as LatexEngine
                  if (value !== 'tectonic' && live) localStorage.setItem(versionKey, live.id)
                  localStorage.setItem(engineKey, value)
                  setEngine(value)
                }}
              >
                {(Object.keys(engineNames) as LatexEngine[]).map((name) => {
                  const missing = name !== 'tectonic' && !systemEngines.includes(name)
                  return (
                    <option key={name} value={name} disabled={missing}>
                      {engineNames[name]}
                      {missing ? ' · cần TeX Live + latexmk' : ''}
                      {index.suggested === name ? ' · gợi ý' : ''}
                    </option>
                  )
                })}
              </select>
            </label>
            {(versions.length > 0 || installation) && (
              <select
                aria-label="Phiên bản TeX Live"
                title={live?.label || 'Chọn lại bản TeX Live'}
                value={live?.id ?? installation}
                disabled={busy || checking || installing}
                onChange={(e) => {
                  setInstallation(e.target.value)
                  localStorage.setItem(versionKey, e.target.value)
                }}
                className="max-w-36 rounded border border-slate-700 bg-slate-800 px-2 py-1"
              >
                {!live && (
                  <option disabled value={installation}>
                    Bản đã lưu bị thiếu
                  </option>
                )}
                {versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
            )}
            {engine !== 'tectonic' && (
              <button
                onClick={() => void compile(true, true)}
                disabled={busy || !available || checking}
                className="rounded border border-slate-700 px-2 py-1 hover:bg-slate-800 disabled:opacity-50"
              >
                Biên dịch từ đầu
              </button>
            )}
            {index.suggested && index.suggested !== engine && engine === 'tectonic' && (
              <span className="text-sky-300">Gợi ý {engineNames[index.suggested]}</span>
            )}
            <button
              onClick={toPdf}
              disabled={!points.length}
              className="ml-auto flex items-center gap-1.5 rounded border border-slate-700 px-2 py-1 disabled:opacity-50"
              title={
                points.length
                  ? 'Tới vị trí con trỏ trên PDF. Nhấp đúp PDF để quay lại mã nguồn.'
                  : 'Biên dịch để tạo bản đồ SyncTeX'
              }
            >
              Tới PDF <ArrowRight size={14} />
            </button>
          </div>
        )}
        {!checking && engine !== 'tectonic' && !available && (
          <p role="alert" className="px-4 py-2 text-xs text-amber-300">
            Không tìm thấy {engineNames[engine]} và latexmk cùng bản cài. Chọn lại phiên bản TeX Live hoặc bộ biên dịch.
          </p>
        )}
        {needsTectonic && engine === 'tectonic' && !checking && !compiler.available && (
          <div className="flex items-center justify-between gap-3 border-b border-blue-800 bg-blue-950/40 px-4 py-3 text-xs text-blue-100">
            <p>
              Cài bộ biên dịch một lần để tạo PDF. Lần đầu biên dịch cần mạng để tải gói LaTeX; các lần sau dùng lại bộ
              nhớ đệm.
            </p>
            <button
              disabled={installing}
              onClick={() => void install()}
              className="flex shrink-0 items-center gap-2 rounded bg-blue-600 px-3 py-2 disabled:opacity-50"
            >
              {installing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wrench className="h-4 w-4" />}
              {installing ? 'Đang cài…' : 'Cài bộ biên dịch'}
            </button>
          </div>
        )}
        {(actionError || snapshot.error) && (
          <div
            role="alert"
            className="flex items-start justify-between gap-3 border-b border-rose-800 bg-rose-950/40 px-4 py-2 text-xs text-rose-200 whitespace-pre-wrap"
          >
            <span className="flex-1">
              {actionError || snapshot.error}
              {!actionError && snapshot.hint && <strong className="mt-1 block">{snapshot.hint}</strong>}
            </span>
            {snapshot.errorLocation && (
              <button onClick={gotoReportError} className="shrink-0 underline hover:text-white">
                Đi tới dòng {snapshot.errorLocation.line}
              </button>
            )}
          </div>
        )}
        {snapshot.warning && (
          <div role="status" className="border-b border-amber-800 bg-amber-950/40 px-4 py-2 text-xs text-amber-200">
            {snapshot.warning}
          </div>
        )}
        {message && (
          <div role="status" className="border-b border-slate-700 px-4 py-2 text-xs text-emerald-300 break-all">
            {message}
          </div>
        )}
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2 text-xs text-slate-400">
          <span>
            {snapshot.builtWith && hasCompiledPdf && (
              <span className="mr-2 text-slate-300">
                {snapshot.builtWith}
                {snapshot.buildMode === 'incremental'
                  ? ' · Dùng cache'
                  : snapshot.buildMode === 'clean'
                    ? ' · Từ đầu'
                    : ''}
              </span>
            )}
            {snapshot.state === 'compiling'
              ? reference && isMarkdown && !usesPandoc
                ? `Đang tạo bản PDF từ ${tab.activeEntryFile}…`
                : pdf
                  ? 'Đang biên dịch, giữ PDF thành công gần nhất.'
                  : 'Đang biên dịch…'
              : snapshot.state === 'error' || snapshot.state === 'cancelled'
                ? reference
                  ? 'Biên dịch chưa thành công; đang hiển thị bản xem trước mẫu.'
                  : pdf
                    ? 'PDF của lần biên dịch thành công trước.'
                    : 'Chưa có PDF'
                : reference
                  ? isMarkdown && !usesPandoc
                    ? `Đang hiển thị bản xem trước mẫu; chỉnh sửa ${tab.activeEntryFile} hoặc bấm cập nhật PDF.`
                    : 'Bản xem trước của template. Biên dịch để cập nhật nội dung bạn đã sửa.'
                  : pdf
                    ? isMarkdown
                      ? 'PDF từ Markdown'
                      : points.length
                        ? 'PDF đã biên dịch · Nhấp đúp vào PDF để tới mã nguồn'
                        : 'PDF đã biên dịch · Không có dữ liệu SyncTeX'
                    : 'Chưa có PDF'}
          </span>
          {snapshot.state === 'compiling' && (
            <span className="flex items-center gap-1 text-amber-300">
              <Loader2 className="h-3 w-3 animate-spin" />
              Đang biên dịch
            </span>
          )}
        </div>
        <PanelGroup direction="horizontal" autoSaveId={`report-layout-${project.id}`} className="min-h-0 flex-1">
          <Panel defaultSize={isMarkdown ? 16 : 19} minSize={10} maxSize={30}>
            <div className="flex h-full flex-col">
              <div className="min-h-0 flex-1">
                <FileTree
                  rootPath={project.path}
                  flush={async () => {
                    const checkBusy = () => {
                      if (busy || action.current)
                        throw new Error('Chờ biên dịch hoặc xuất PDF xong trước khi thay đổi tệp.')
                    }
                    checkBusy()
                    await documents.flushProject(project.path)
                    checkBusy()
                  }}
                  onRenamed={handleRenamed}
                  nodes={tree}
                  activeFilePath={tab.activeFilePath}
                  onSelectFile={selectFile}
                  onRefresh={() => void refreshTree()}
                />
              </div>
              {!isMarkdown && <LatexOutline index={index} jump={jump} root={project.path} />}
            </div>
          </Panel>
          <PanelResizeHandle className="w-1 bg-slate-800 hover:bg-blue-500" />
          <Panel defaultSize={isMarkdown ? 40 : 39} minSize={20}>
            <React.Suspense fallback={<div className="p-4 text-xs text-slate-400">Đang mở trình soạn thảo…</div>}>
              <EditorPane
                ref={editorRef}
                latexProject={isMarkdown ? undefined : index}
                markdownReport={isMarkdown}
                projectRoot={project.path}
                active={props.visible}
                filePath={tab.activeFilePath}
                settings={settings.editor}
                appThemeId={effectiveThemeId}
                flashMs={settings.preview.sourceJump.flashMs}
                errorMarker={snapshot.errorLocation}
                onFileChange={selectFile}
              />
            </React.Suspense>
          </Panel>
          <PanelResizeHandle className="w-1 bg-slate-800 hover:bg-blue-500" />
          <Panel defaultSize={isMarkdown ? 44 : 42} minSize={25}>
            <PdfPreview data={pdf} target={target} onSource={points.length ? fromPdf : undefined} />
          </Panel>
        </PanelGroup>
        {consoleOpen && !isMarkdown && <LatexLog snapshot={snapshot} jump={jump} close={() => setConsoleOpen(false)} />}
        {consoleOpen && isMarkdown && (
          <div
            aria-label="Nhật ký LaTeX"
            className="h-40 shrink-0 overflow-auto border-t border-slate-700 bg-black/50 p-3 font-mono text-[11px] text-slate-400"
          >
            <pre className="whitespace-pre-wrap">{snapshot.logs.join('\n') || 'Chưa có nhật ký biên dịch.'}</pre>
          </div>
        )}
      </div>
    </div>
  )
}
