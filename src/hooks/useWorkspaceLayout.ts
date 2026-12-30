import { useRef, useState, useEffect, useLayoutEffect, useCallback, useMemo } from 'react'
import type { ImperativePanelHandle, ImperativePanelGroupHandle } from 'react-resizable-panels'
const DEFAULT_HORIZONTAL = [18, 41, 41]
const DEFAULT_CONSOLE_SIZE = 25
const horizontalKey = (projectId: string) => `slidev-layout-h-${projectId}`
const consoleSizeKey = (projectId: string) => `slidev-console-size-${projectId}`

function validLayout(value: unknown, length: number): number[] | null {
  if (!Array.isArray(value) || value.length !== length) return null
  if (!value.every((size) => typeof size === 'number' && Number.isFinite(size) && size >= 0)) return null
  const total = value.reduce((sum: number, size: number) => sum + size, 0)
  return Math.abs(total - 100) < 1 ? value : null
}

/** Saved horizontal layout, falling back to the format react-resizable-panels' autoSaveId used to write. */
function readHorizontalLayout(projectId: string): number[] | null {
  try {
    const own = validLayout(JSON.parse(localStorage.getItem(horizontalKey(projectId)) || 'null'), 3)
    if (own) return own
    const legacy = JSON.parse(localStorage.getItem(`react-resizable-panels:workspace-h-${projectId}`) || 'null')
    for (const entry of Object.values(legacy || {})) {
      const layout = validLayout((entry as { layout?: unknown })?.layout, 3)
      if (layout) return layout
    }
  } catch {
    /* Corrupt entries fall back to the default layout. */
  }
  return null
}

function readConsoleSize(projectId: string): number {
  const size = Number(localStorage.getItem(consoleSizeKey(projectId)))
  return size >= 10 && size <= 60 ? size : DEFAULT_CONSOLE_SIZE
}

export function useWorkspaceLayout(projectId: string) {
  const [isFileTreeCollapsed, setIsFileTreeCollapsed] = useState<boolean>(false)
  const [consoleVisibility, setConsoleVisibility] = useState(() => ({
    projectId,
    open: projectId ? localStorage.getItem(`slidev-console-open-${projectId}`) === 'true' : false
  }))
  // Derive synchronously for the active projectId so tab switches never render a stale `false`
  // that would collapse the panel and overwrite the destination tab's saved console state.
  const isConsoleOpen =
    consoleVisibility.projectId === projectId
      ? consoleVisibility.open
      : projectId
        ? localStorage.getItem(`slidev-console-open-${projectId}`) === 'true'
        : false
  const syncingConsoleRef = useRef(false)
  const fileTreePanelRef = useRef<ImperativePanelHandle>(null)
  const editorPanelRef = useRef<ImperativePanelHandle>(null)
  const previewPanelRef = useRef<ImperativePanelHandle>(null)
  const consolePanelRef = useRef<ImperativePanelHandle>(null)
  const horizontalGroupRef = useRef<ImperativePanelGroupHandle>(null)
  const verticalGroupRef = useRef<ImperativePanelGroupHandle>(null)
  // Read during render, before the panel groups can report (and save) the previous project's layout.
  const savedHorizontal = useMemo(() => (projectId ? readHorizontalLayout(projectId) : null), [projectId])
  useLayoutEffect(() => {
    horizontalGroupRef.current?.setLayout(savedHorizontal ?? DEFAULT_HORIZONTAL)
  }, [projectId, savedHorizontal])
  const saveHorizontalLayout = useCallback(
    (sizes: number[]) => {
      if (projectId) localStorage.setItem(horizontalKey(projectId), JSON.stringify(sizes))
    },
    [projectId]
  )
  const saveVerticalLayout = useCallback(
    (sizes: number[]) => {
      const consoleSize = sizes[1]
      if (projectId && consoleSize >= 10) localStorage.setItem(consoleSizeKey(projectId), String(consoleSize))
    },
    [projectId]
  )
  useEffect(() => {
    if (!projectId) return
    const open = localStorage.getItem(`slidev-console-open-${projectId}`) === 'true'
    setConsoleVisibility({ projectId, open })
    setIsFileTreeCollapsed(fileTreePanelRef.current?.isCollapsed() ?? false)
  }, [projectId])

  useEffect(() => {
    const panel = consolePanelRef.current
    if (!panel) return
    syncingConsoleRef.current = true
    try {
      if (isConsoleOpen) {
        const size = readConsoleSize(projectId)
        if (panel.isCollapsed()) panel.expand(size)
        verticalGroupRef.current?.setLayout([100 - size, size])
      } else if (!panel.isCollapsed()) {
        panel.collapse()
      }
    } finally {
      syncingConsoleRef.current = false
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
    syncingConsoleRef,
    setConsoleVisibility,
    setConsoleOpen,
    saveHorizontalLayout,
    saveVerticalLayout,
    resetHorizontalLayout,
    resetVerticalLayout
  }
}
