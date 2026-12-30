import { ArrowLeft, FileText, X } from 'lucide-react'
import { isReportKind } from '../../shared/projectKinds'
import { useProcessStatus } from '../state/processStore'
import type { OpenTab } from '../pages/ProjectWorkspace'
export function WorkspaceTabBar({
  openTabs,
  activeTabId,
  onSelectTab,
  onCloseTab,
  onGoHome
}: {
  openTabs: OpenTab[]
  activeTabId: string
  onSelectTab: (id: string) => void
  onCloseTab: (id: string) => void
  onGoHome: () => void
}) {
  return (
    <div
      role="tablist"
      aria-label="Dự án đang mở"
      style={{ paddingLeft: 'var(--macos-traffic-inset, 8px)' }}
      className="app-chrome desktop-drag-region flex h-10 shrink-0 items-center bg-slate-900 pr-2 gap-1.5 overflow-x-auto select-none"
    >
      <button
        onClick={onGoHome}
        title="Về màn hình chính (Home Dashboard)"
        className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800/50 hover:bg-slate-800 text-slate-400 hover:text-slate-50 text-xs font-medium transition-colors mr-1 shrink-0"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        <span>Home</span>
      </button>

      {openTabs.map((tab) => {
        const isActive = tab.project.id === activeTabId
        return (
          <div
            key={tab.project.id}
            role="tab"
            aria-label={tab.project.name}
            aria-selected={isActive}
            tabIndex={0}
            onClick={() => onSelectTab(tab.project.id)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onSelectTab(tab.project.id)
              }
            }}
            className={`group flex items-center gap-2 px-3 py-1 rounded-lg text-xs cursor-pointer border transition-all shrink-0 max-w-[220px] ${
              isActive
                ? 'nav-active-raised font-medium'
                : 'border-transparent text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'
            }`}
          >
            {isReportKind(tab.project.kind) ? (
              <FileText className="w-3.5 h-3.5 text-blue-400 shrink-0" />
            ) : (
              <TabStatus tab={tab} />
            )}

            <span className="truncate">{tab.project.name}</span>

            <button
              onClick={(e) => {
                e.stopPropagation()
                onCloseTab(tab.project.id)
              }}
              title="Đóng tab này"
              className="p-0.5 rounded hover:bg-slate-800 opacity-60 group-hover:opacity-100 text-slate-400 hover:text-slate-50"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )
      })}
    </div>
  )
}

function TabStatus({ tab }: { tab: OpenTab }) {
  const live = useProcessStatus(tab.project.id).status
  tab = live ? { ...tab, status: live.status, serverPort: live.port } : tab
  return (
    <>
      {' '}
      <div
        className={`w-2 h-2 rounded-full shrink-0 ${
          tab.status === 'running'
            ? 'bg-emerald-400 ring-2 ring-emerald-400/20'
            : tab.status === 'starting' || tab.status === 'installing' || tab.status === 'queued'
              ? 'bg-amber-400 animate-pulse'
              : tab.status === 'error'
                ? 'bg-rose-400'
                : 'bg-slate-600'
        }`}
        title={`Trạng thái: ${tab.status}`}
      />
      {tab.serverPort && <span className="text-[10px] text-slate-500 font-mono">:{tab.serverPort}</span>}
    </>
  )
}
