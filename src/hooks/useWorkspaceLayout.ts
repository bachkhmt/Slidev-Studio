import { useRef, useState, useEffect, useCallback } from 'react'
import type { ImperativePanelHandle, ImperativePanelGroupHandle } from 'react-resizable-panels'
export function useWorkspaceLayout(projectId: string) {
  const [isFileTreeCollapsed, setIsFileTreeCollapsed] = useState<boolean>(false)
  const [consoleVisibility, setConsoleVisibility] = useState(() => ({
    projectId,
    open: projectId ? localStorage.getItem(`slidev-console-open-${projectId}`) === 'true' : false
  }))
  const isConsoleOpen = consoleVisibility.projectId === projectId && consoleVisibility.open
  const fileTreePanelRef = useRef<ImperativePanelHandle>(null)
  const editorPanelRef = useRef<ImperativePanelHandle>(null)
  const previewPanelRef = useRef<ImperativePanelHandle>(null)
  const consolePanelRef = useRef<ImperativePanelHandle>(null)
  const horizontalGroupRef = useRef<ImperativePanelGroupHandle>(null)
  const verticalGroupRef = useRef<ImperativePanelGroupHandle>(null)
  useEffect(() => {
    if (!projectId) return
    const open = localStorage.getItem(`slidev-console-open-${projectId}`) === 'true'
    setConsoleVisibility({ projectId, open })
    setIsFileTreeCollapsed(fileTreePanelRef.current?.isCollapsed() ?? false)
  }, [projectId])

  useEffect(() => {
    const panel = consolePanelRef.current
    if (!panel) return
    if (isConsoleOpen) {
      if (panel.isCollapsed()) panel.expand(25)
    } else if (!panel.isCollapsed()) {
      panel.collapse()
    }
  }, [isConsoleOpen, projectId])

  const setConsoleOpen = useCallback(
    (open: boolean) => {
      if (projectId) localStorage.setItem(`slidev-console-open-${projectId}`, String(open))
      setConsoleVisibility({ projectId, open })
      const panel = consolePanelRef.current
      if (panel) {
        if (open && panel.isCollapsed()) panel.expand(25)
        if (!open && !panel.isCollapsed()) panel.collapse()
      }
    },
    [projectId]
  )

  const resetHorizontalLayout = (includeFileTree = false) => {
    const treeSize = includeFileTree
      ? 18
      : fileTreePanelRef.current?.isCollapsed()
        ? 0
        : Math.max(18, fileTreePanelRef.current?.getSize() || 18)
    if (includeFileTree) fileTreePanelRef.current?.expand()
    const remainingSize = 100 - treeSize
    horizontalGroupRef.current?.setLayout([treeSize, remainingSize / 2, remainingSize / 2])
  }

  const resetVerticalLayout = () => {
    setConsoleOpen(true)
    verticalGroupRef.current?.setLayout([75, 25])
  }

  return {
    fileTreePanelRef,
    editorPanelRef,
    previewPanelRef,
    consolePanelRef,
    horizontalGroupRef,
    verticalGroupRef,
    isFileTreeCollapsed,
    setIsFileTreeCollapsed,
    isConsoleOpen,
    setConsoleVisibility,
    setConsoleOpen,
    resetHorizontalLayout,
    resetVerticalLayout
  }
}
