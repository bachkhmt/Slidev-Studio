import { useState, useEffect } from 'react'
import {
  RefreshCw,
  Square,
  Play,
  Download,
  Settings as SettingsIcon,
  ChevronLeft,
  ChevronRight,
  FileText,
  RefreshCcwDot,
  Loader2
} from 'lucide-react'
import { ConsoleToggle } from './ConsoleToggle'
import { McpConnectButton } from './McpConnectButton'
import api from '../ipc-client'
import type { OpenTab } from '../pages/ProjectWorkspace'
import type { CollabStatus } from '../../shared/collab'
export function WorkspaceToolbar({
  currentTab,
  onUpdateTab,
  isFileTreeCollapsed,
  toggleFileTree,
  collabStatus,
  handleChangeEntryFile,
  isRecompiling,
  restartDevServer,
  recompileDevServer,
  stopDevServer,
  startDevServer,
  setIsExportOpen,
  isConsoleOpen,
  setConsoleOpen,
  onOpenSettings
}: {
  currentTab: OpenTab
  onUpdateTab: (id: string, update: Partial<OpenTab> | ((tab: OpenTab) => OpenTab)) => void
  isFileTreeCollapsed: boolean
  toggleFileTree: () => void
  collabStatus: CollabStatus | null | undefined
  handleChangeEntryFile: (entry: string) => Promise<void>
  isRecompiling: boolean
  restartDevServer: () => Promise<void>
  recompileDevServer: () => Promise<void>
  stopDevServer: () => Promise<void>
  startDevServer: (entry?: string) => Promise<void>
  setIsExportOpen: (open: boolean) => void
  isConsoleOpen: boolean
  setConsoleOpen: (open: boolean) => void
  onOpenSettings: () => void
}) {
  const projectId = currentTab.project.id
  const [isPortEditing, setIsPortEditing] = useState(false)
  const [portDraft, setPortDraft] = useState('')
  useEffect(() => {
    setIsPortEditing(false)
  }, [projectId])
  const savePreferredPort = async () => {
    if (!currentTab) return
    const value = portDraft.trim() ? Number(portDraft) : undefined
    if (value !== undefined && (!Number.isInteger(value) || value < 1024 || value > 65535)) return
    const updated = await api.projects.updateProject(currentTab.project.id, { preferredPort: value })
    if (updated) onUpdateTab(currentTab.project.id, (tab) => ({ ...tab, project: updated }))
    setIsPortEditing(false)
  }

  return (
    <>
      <header className="app-chrome flex items-center justify-between px-4 py-2 bg-slate-900/90 border-b border-slate-800 text-xs">
        <div className="flex items-center gap-3">
          {/* File Tree toggle */}
          <button
            onClick={() => {
              toggleFileTree()
            }}
            title={isFileTreeCollapsed ? 'Mở thanh cây thư mục' : 'Thu gọn thanh cây thư mục'}
            className="p-1.5 rounded-md hover:bg-slate-800 text-slate-400 hover:text-slate-50 transition-colors"
          >
            {isFileTreeCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>

          {/* Project Title */}
          <div className="flex items-center gap-2">
            <span className="font-bold text-slate-100 text-sm">{currentTab.project.name}</span>
            <div className="relative">
              <button
                onClick={() => {
                  setPortDraft(currentTab.project.preferredPort ? String(currentTab.project.preferredPort) : '')
                  setIsPortEditing((open) => !open)
                }}
                title="Cổng riêng cho dự án"
                className="rounded border border-slate-700 px-1.5 py-0.5 font-mono text-[10px] text-slate-400 hover:text-slate-100"
              >
                {currentTab.project.preferredPort ? `Port ${currentTab.project.preferredPort}` : 'Mặc định'}
              </button>
              {isPortEditing && (
                <div className="absolute left-0 top-7 z-50 w-56 rounded-xl border border-slate-700 bg-slate-900 p-3 shadow-xl">
                  <label className="text-[11px] text-slate-400">Cổng dự án (để trống dùng mặc định)</label>
                  <input
                    type="number"
                    min="1024"
                    max="65535"
                    value={portDraft}
                    onChange={(event) => setPortDraft(event.target.value)}
                    className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 font-mono text-xs text-slate-100"
                  />
                  <div className="mt-2 flex justify-end gap-2">
                    <button onClick={() => setIsPortEditing(false)} className="px-2 py-1 text-xs text-slate-400">
                      Hủy
                    </button>
                    <button onClick={savePreferredPort} className="rounded bg-blue-600 px-2 py-1 text-xs text-white">
                      Áp dụng
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Entry file selector (for multi-entry projects) */}
          <div className="flex items-center gap-1.5 bg-slate-800/80 px-2.5 py-1 rounded-lg border border-slate-700/60">
            <FileText className="w-3.5 h-3.5 text-blue-400" />
            {!collabStatus && currentTab.project.entryFiles.length > 1 ? (
              <select
                value={currentTab.activeEntryFile}
                onChange={(e) => handleChangeEntryFile(e.target.value)}
                className="bg-transparent text-slate-200 text-xs font-mono focus:outline-none cursor-pointer"
              >
                {currentTab.project.entryFiles.map((file) => (
                  <option key={file} value={file} className="bg-slate-900 text-white">
                    {file}
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-slate-300 font-mono text-xs">{currentTab.activeEntryFile}</span>
            )}
          </div>

          {/* Status Badge */}
          <div className="flex items-center gap-1.5">
            <span
              className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium flex items-center gap-1.5 ${
                currentTab.status === 'running'
                  ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                  : currentTab.status === 'starting' || currentTab.status === 'queued'
                    ? 'bg-amber-500/10 text-amber-400 border border-amber-500/30'
                    : currentTab.status === 'installing'
                      ? 'bg-blue-500/10 text-blue-400 border border-blue-500/30'
                      : currentTab.status === 'error'
                        ? 'bg-rose-500/10 text-rose-400 border border-rose-500/30'
                        : 'bg-slate-800 text-slate-400 border border-slate-700'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  currentTab.status === 'running'
                    ? 'bg-emerald-400'
                    : currentTab.status === 'starting' ||
                        currentTab.status === 'installing' ||
                        currentTab.status === 'queued'
                      ? 'bg-amber-400 animate-ping'
                      : currentTab.status === 'error'
                        ? 'bg-rose-400'
                        : 'bg-slate-500'
                }`}
              />
              {currentTab.status === 'running'
                ? `Running (Port ${currentTab.serverPort})`
                : currentTab.status === 'starting'
                  ? isRecompiling
                    ? 'Recompiling (--force)...'
                    : 'Starting DevServer...'
                  : currentTab.status === 'queued'
                    ? 'Đang chờ slot server...'
                    : currentTab.status === 'installing'
                      ? 'Installing dependencies...'
                      : currentTab.status === 'error'
                        ? 'Server Error'
                        : 'Server Stopped'}
            </span>
          </div>
        </div>

        {/* Server Controls & Action Buttons */}
        <div className="flex items-center gap-2">
          {currentTab.status === 'running' ? (
            <>
              <button
                onClick={restartDevServer}
                title="Khởi động lại Slidev Server"
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-slate-50 transition-colors border border-slate-700"
              >
                <RefreshCw className="w-3.5 h-3.5 text-blue-400" />
                <span>Restart</span>
              </button>
              <button
                onClick={recompileDevServer}
                title="Khác Restart: buộc Vite bỏ cache và đóng gói dependency lại (--force)"
                disabled={isRecompiling}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-300 hover:text-slate-50 transition-colors border border-slate-700"
              >
                <RefreshCcwDot className="w-3.5 h-3.5 text-amber-400" />
                <span>{isRecompiling ? 'Recompiling...' : 'Recompile'}</span>
              </button>
              <button
                onClick={stopDevServer}
                title="Dừng Slidev Server"
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-rose-950/60 text-slate-300 hover:text-rose-400 transition-colors border border-slate-700"
              >
                <Square className="w-3.5 h-3.5 fill-current text-rose-400" />
                <span>Stop</span>
              </button>
            </>
          ) : currentTab.status === 'starting' ||
            currentTab.status === 'installing' ||
            currentTab.status === 'queued' ? (
            <div className="flex items-center gap-1.5">
              <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800 text-slate-400 font-medium opacity-80">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>
                  {currentTab.status === 'installing'
                    ? 'Installing…'
                    : currentTab.status === 'queued'
                      ? 'Queued…'
                      : 'Starting…'}
                </span>
              </span>
              <button
                onClick={stopDevServer}
                title="Huỷ khởi chạy Slidev Server"
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-rose-950/60 text-slate-300 hover:text-rose-400 transition-colors border border-slate-700"
              >
                <Square className="w-3 h-3 fill-current text-rose-400" />
                <span>Huỷ</span>
              </button>
            </div>
          ) : (
            <button
              onClick={() => startDevServer()}
              title="Chạy Slidev Server"
              className="flex items-center gap-1 px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium transition-colors shadow-sm"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Start</span>
            </button>
          )}

          <McpConnectButton />
          <div className="h-4 w-[1px] bg-slate-800 mx-1" />

          {/* Export Button */}
          <button
            onClick={() => setIsExportOpen(true)}
            className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-blue-600/20 hover:bg-blue-600 text-blue-400 hover:text-slate-50 font-medium transition-colors border border-blue-500/30"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Xuất Slide</span>
          </button>

          {/* Console Drawer Toggle */}
          <ConsoleToggle projectId={projectId} open={isConsoleOpen} onToggle={() => setConsoleOpen(!isConsoleOpen)} />

          {/* Settings */}
          <button
            onClick={onOpenSettings}
            title="Cài đặt"
            className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-slate-50 transition-colors"
          >
            <SettingsIcon className="w-4 h-4" />
          </button>
        </div>
      </header>
    </>
  )
}
