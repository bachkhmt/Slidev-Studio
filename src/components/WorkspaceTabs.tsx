import { isReportKind } from '../../shared/projectKinds'
import React from 'react'
import { ArrowLeft, FileText, X } from 'lucide-react'
import type { OpenTab } from '../pages/ProjectWorkspace'
import { useProcessStatus } from '../state/processStore'

const WorkspaceTabItem: React.FC<{
  tab: OpenTab
  active: boolean
  onSelect: (id: string) => void
  onClose: (id: string) => void
}> = ({ tab, active, onSelect, onClose }) => {
  const live = useProcessStatus(tab.project.id).status
  const status = live?.status || tab.status
  const port = live?.port ?? tab.serverPort
  return (
    <div
      role="tab"
      aria-label={tab.project.name}
      aria-selected={active}
      tabIndex={0}
      onClick={() => onSelect(tab.project.id)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onSelect(tab.project.id)
        }
      }}
      className={`group flex items-center gap-2 px-3 py-1 rounded-lg text-xs cursor-pointer border transition-all shrink-0 max-w-[220px] ${active ? 'nav-active-raised font-medium' : 'border-transparent text-slate-400 hover:bg-slate-800/60'}`}
    >
      {isReportKind(tab.project.kind) ? (
        <FileText className="h-3.5 w-3.5 text-blue-400" />
      ) : (
        <span
          className={`h-2 w-2 rounded-full ${status === 'running' ? 'bg-emerald-400' : status === 'starting' || status === 'installing' || status === 'queued' ? 'bg-amber-400 animate-pulse' : status === 'error' ? 'bg-rose-400' : 'bg-slate-600'}`}
        />
      )}
      <span className="truncate">{tab.project.name}</span>
      {port && <span className="text-[10px] text-slate-500 font-mono">:{port}</span>}
      <button
        title="Đóng tab này"
        onClick={(event) => {
          event.stopPropagation()
          onClose(tab.project.id)
        }}
        className="rounded p-0.5 text-slate-400 hover:bg-slate-800"
      >
        <X className="h-3 w-3" />
      </button>
    </div>
  )
}

export function WorkspaceTabs({
  tabs,
  activeId,
  onSelect,
  onClose,
  onHome
}: {
  tabs: OpenTab[]
  activeId: string
  onSelect: (id: string) => void
  onClose: (id: string) => void
  onHome: () => void
}) {
  return (
    <div
      role="tablist"
      aria-label="Dự án đang mở"
      style={{ paddingLeft: 'var(--macos-traffic-inset, 8px)' }}
      className="app-chrome desktop-drag-region flex h-10 shrink-0 items-center bg-slate-900 pr-2 gap-1.5 overflow-x-auto select-none"
    >
      <button
        onClick={onHome}
        title="Về màn hình chính (Home Dashboard)"
        className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800/50 hover:bg-slate-800 text-slate-400 text-xs mr-1 shrink-0"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        Home
      </button>
      {tabs.map((tab) => (
        <WorkspaceTabItem
          key={tab.project.id}
          tab={tab}
          active={tab.project.id === activeId}
          onSelect={onSelect}
          onClose={onClose}
        />
      ))}
    </div>
  )
}
