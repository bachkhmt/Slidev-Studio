import type { ProjectItem, ProcessStatusType } from '../ipc-client'
import type { LogEntry } from '../components/ProcessConsole'
import { useWorkspaceModel } from '../hooks/useWorkspaceModel'
import { WorkspaceView } from '../components/WorkspaceView'

export interface OpenTab {
  project: ProjectItem
  activeEntryFile: string
  activeFilePath: string
  serverPort?: number
  serverUrl?: string
  lanUrl?: string
  status: ProcessStatusType
  logs: LogEntry[]
  error?: string
}

export interface ProjectWorkspaceProps {
  openTabs: OpenTab[]
  activeTabId: string
  onSelectTab: (id: string) => void
  onCloseTab: (id: string) => void
  onGoHome: () => void
  onUpdateTab: (id: string, updater: Partial<OpenTab> | ((prev: OpenTab) => OpenTab)) => void
  onOpenSettings: () => void
}

export function ProjectWorkspace(props: ProjectWorkspaceProps) {
  return <WorkspaceView model={useWorkspaceModel(props)} />
}
