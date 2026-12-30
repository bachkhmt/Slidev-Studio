import React from 'react'
import { isReportKind } from '../../shared/projectKinds'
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
  visible?: boolean
  openTabs: OpenTab[]
  activeTabId: string
  onSelectTab: (id: string) => void
  onCloseTab: (id: string) => void
  onGoHome: () => void
  onUpdateTab: (id: string, updater: Partial<OpenTab> | ((prev: OpenTab) => OpenTab)) => void
  onOpenSettings: () => void
}

const ReportWorkspace = React.lazy(() =>
  import('./ReportWorkspace').then((module) => ({ default: module.ReportWorkspace }))
)

function SlidevWorkspace(props: ProjectWorkspaceProps) {
  return <WorkspaceView model={useWorkspaceModel(props)} />
}

export function ProjectWorkspace(props: ProjectWorkspaceProps) {
  const selected = props.openTabs.find((tab) => tab.project.id === props.activeTabId) || props.openTabs[0]
  return isReportKind(selected?.project.kind) ? (
    <ReportWorkspace key={JSON.stringify([selected!.project.id,selected!.activeEntryFile])} {...props} />
  ) : (
    <SlidevWorkspace {...props} />
  )
}
