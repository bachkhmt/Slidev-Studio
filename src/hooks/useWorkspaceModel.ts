import { useWorkspaceLayout } from './useWorkspaceLayout'
import { useDevServer } from './useDevServer'
import { useFileTree } from './useFileTree'
import { useEditorPreviewSync } from './useEditorPreviewSync'
import { SlideMapCache } from '../lib/slideMap'
import { useState, useCallback, useMemo, useRef } from 'react'
import api from '../ipc-client'
import { useSettings } from '../settings/SettingsContext'
import { processStore, useProcessStatus } from '../state/processStore'
import { isSectionFile, type CollabStatus } from '../../shared/collab'
import type { EditorPaneHandle } from '../components/EditorPane'
import type { PreviewPaneHandle } from '../components/PreviewPane'
import type { ProjectWorkspaceProps } from '../pages/ProjectWorkspace'

export function useWorkspaceModel({
  visible = true,
  openTabs,
  activeTabId,
  onSelectTab,
  onCloseTab,
  onGoHome,
  onUpdateTab,
  onOpenSettings
}: ProjectWorkspaceProps) {
  const slideMapRef = useRef(new SlideMapCache(api.fs.readFile))
  const selectedTab = openTabs.find((t) => t.project.id === activeTabId) || openTabs[0]
  const processSnapshot = useProcessStatus(selectedTab?.project.id)
  const liveStatus = processSnapshot.status
  const currentTab = useMemo(
    () =>
      selectedTab
        ? {
            ...selectedTab,
            status: liveStatus?.status || selectedTab.status,
            serverPort: liveStatus?.port ?? selectedTab.serverPort,
            serverUrl: liveStatus?.url ?? selectedTab.serverUrl,
            lanUrl: liveStatus?.lanUrl ?? selectedTab.lanUrl,
            error: liveStatus ? liveStatus.error : selectedTab.error
          }
        : selectedTab,
    [selectedTab, liveStatus]
  )
  const projectId = currentTab?.project.id
  const projectPath = currentTab?.project.path
  const activeEntryFile = selectedTab?.activeEntryFile

  const [collab, setCollab] = useState<{ projectId: string; status: CollabStatus | null } | null>(null)
  const [collabBusyMap, setCollabBusyMap] = useState<Record<string, boolean>>({})
  const collabBusy = Boolean(projectId && collabBusyMap[projectId])
  const setCollabBusy = useCallback(
    (busy: boolean) => {
      if (!projectId) return
      setCollabBusyMap((prev) => {
        if (Boolean(prev[projectId]) === busy) return prev
        const next = { ...prev }
        if (busy) next[projectId] = true
        else delete next[projectId]
        return next
      })
    },
    [projectId]
  )
  const [collabLogin, setCollabLogin] = useState('')
  const [editorReload, setEditorReload] = useState(0)
  const collabStatus = collab?.projectId === projectId ? collab.status : undefined
  const assignedSection = collabStatus?.manifest.sections.find((s) => s.id === collabStatus.sectionId)
  const relativeEditorFile =
    selectedTab?.activeFilePath?.replace(/\\/g, '/').slice((projectPath?.replace(/\\/g, '/').length || 0) + 1) || ''
  const editorReadOnly =
    collabStatus === undefined ||
    (!!collabStatus &&
      (!assignedSection ||
        assignedSection.owner.toLowerCase() !== collabLogin.toLowerCase() ||
        !isSectionFile(assignedSection, relativeEditorFile)))

  const [isExportOpen, setIsExportOpen] = useState<boolean>(false)
  const [serverRestartNeeded, setServerRestartNeeded] = useState(
    () => localStorage.getItem('studio-server-settings-pending') === 'true'
  )
  const [sourceToast, setSourceToast] = useState('')
  const layout = useWorkspaceLayout(projectId)
  const { fileTreePanelRef, editorPanelRef, isFileTreeCollapsed, isConsoleOpen, setConsoleOpen } = layout
  const previewRef = useRef<PreviewPaneHandle>(null)
  const editorRef = useRef<EditorPaneHandle>(null)
  const { settings, effectiveThemeId } = useSettings()
  const compileError = processSnapshot.compileError
  const { compileErrorMarker, gotoCompileError, handleEditorCursorChange, handleSourceClick } = useEditorPreviewSync({
    projectPath,
    activeEntryFile,
    settings,
    compileError,
    previewRef,
    editorRef,
    editorPanelRef,
    setSourceToast,
    slideMapRef
  })

  const { fileTree, refreshFileTree } = useFileTree(projectPath, (file) => slideMapRef.current.invalidate(file))

  const restartComplete = useCallback(() => {
    setServerRestartNeeded(false)
    localStorage.setItem('studio-server-settings-pending', 'false')
  }, [])
  const {
    startDevServer,
    restartDevServer,
    stopDevServer,
    recompileDevServer,
    isRecompiling,
    restoreComplete,
    activeRestoreTarget
  } = useDevServer(currentTab, onUpdateTab, previewRef, settings.preview.restoreSlideAfterRestart, restartComplete)
  const selectFile = useCallback(
    (file: string) => {
      onUpdateTab(projectId, { activeFilePath: file })
    },
    [projectId, onUpdateTab]
  )
  const dismissError = useCallback(() => processStore.dismissCompileError(projectId), [projectId])
  const retryServer = useCallback(() => {
    void startDevServer()
  }, [startDevServer])

  // Handle entry file change (e.g. from slides-academic.md to slides-scholarly.md)
  const handleChangeEntryFile = async (newEntry: string) => {
    if (newEntry === currentTab.activeEntryFile) return
    onUpdateTab(projectId, {
      activeEntryFile: newEntry,
      activeFilePath: `${projectPath}/${newEntry}`
    })
    await startDevServer(newEntry)
  }

  return {
    visible,
    collabBusy,
    currentTab,
    openTabs,
    activeTabId,
    onSelectTab,
    onCloseTab,
    onGoHome,
    onUpdateTab,
    onOpenSettings,
    projectId,
    projectPath,
    collabStatus,
    setCollab,
    setCollabLogin,
    setCollabBusy,
    setEditorReload,
    setIsExportOpen,
    serverRestartNeeded,
    setServerRestartNeeded,
    sourceToast,
    setSourceToast,
    layout,
    fileTreePanelRef,
    isFileTreeCollapsed,
    isConsoleOpen,
    setConsoleOpen,
    previewRef,
    editorRef,
    settings,
    effectiveThemeId,
    compileErrorMarker,
    gotoCompileError,
    handleEditorCursorChange,
    handleSourceClick,
    fileTree,
    refreshFileTree,
    startDevServer,
    restartDevServer,
    stopDevServer,
    recompileDevServer,
    isRecompiling,
    restoreComplete,
    activeRestoreTarget,
    selectFile,
    dismissError,
    retryServer,
    handleChangeEntryFile,
    editorReadOnly,
    editorReload,
    processSnapshot,
    isExportOpen
  }
}
