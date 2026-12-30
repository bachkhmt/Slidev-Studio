import type { ReactNode } from 'react'
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import type { useWorkspaceLayout } from '../hooks/useWorkspaceLayout'
export function WorkspacePanes({
  projectId,
  layout,
  files,
  editor,
  preview,
  console
}: {
  projectId: string
  layout: ReturnType<typeof useWorkspaceLayout>
  files: ReactNode
  editor: ReactNode
  preview: ReactNode
  console: ReactNode
}) {
  const {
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
    resetHorizontalLayout,
    resetVerticalLayout,
    saveHorizontalLayout,
    saveVerticalLayout
  } = layout
  return (
    <>
      <PanelGroup
        ref={verticalGroupRef}
        direction="vertical"
        onLayout={saveVerticalLayout}
        className="flex-1 min-h-0 min-w-0"
      >
        <Panel defaultSize={100} minSize={40} className="min-h-0 min-w-0 overflow-hidden">
          <PanelGroup
            ref={horizontalGroupRef}
            direction="horizontal"
            onLayout={saveHorizontalLayout}
            className="h-full w-full min-h-0 min-w-0"
          >
            <Panel
              ref={fileTreePanelRef}
              defaultSize={18}
              minSize={0}
              maxSize={35}
              collapsible
              collapsedSize={0}
              onCollapse={() => setIsFileTreeCollapsed(true)}
              onExpand={() => setIsFileTreeCollapsed(false)}
              onResize={(size) => {
                if (size <= 0.1 && !isFileTreeCollapsed) setIsFileTreeCollapsed(true)
                if (size > 0.1 && isFileTreeCollapsed) setIsFileTreeCollapsed(false)
              }}
              className="min-h-0 min-w-0 overflow-hidden"
            >
              {files}
            </Panel>
            <PanelResizeHandle
              hitAreaMargins={{ coarse: 12, fine: 4 }}
              onDoubleClick={() => resetHorizontalLayout(true)}
              className="group relative z-10 w-[3px] shrink-0 bg-slate-800 hover:bg-blue-500/70 active:bg-blue-500 transition-colors cursor-col-resize"
              title="Kéo để đổi kích thước · nhấp đúp để đặt lại"
            >
              <div className="absolute inset-y-0 -left-1 -right-1" />
            </PanelResizeHandle>
            <Panel ref={editorPanelRef} defaultSize={41} minSize={20} className="min-h-0 min-w-0 overflow-hidden">
              {editor}
            </Panel>
            <PanelResizeHandle
              hitAreaMargins={{ coarse: 12, fine: 4 }}
              onDoubleClick={() => resetHorizontalLayout()}
              className="group relative z-10 w-[3px] shrink-0 bg-slate-800 hover:bg-blue-500/70 active:bg-blue-500 transition-colors cursor-col-resize"
              title="Kéo để đổi kích thước · nhấp đúp để đặt lại"
            >
              <div className="absolute inset-y-0 -left-1 -right-1" />
            </PanelResizeHandle>
            <Panel ref={previewPanelRef} defaultSize={41} minSize={20} className="min-h-0 min-w-0 overflow-hidden">
              {preview}
            </Panel>
          </PanelGroup>
        </Panel>

        {isConsoleOpen && (
          <PanelResizeHandle
            hitAreaMargins={{ coarse: 12, fine: 4 }}
            onDoubleClick={resetVerticalLayout}
            className="group relative z-10 h-[3px] shrink-0 bg-slate-800 hover:bg-blue-500/70 active:bg-blue-500 transition-colors cursor-row-resize"
            title="Kéo để đổi chiều cao · nhấp đúp để đặt lại"
          >
            <div className="absolute -top-1 -bottom-1 inset-x-0" />
          </PanelResizeHandle>
        )}
        <Panel
          ref={consolePanelRef}
          defaultSize={0}
          minSize={10}
          maxSize={60}
          collapsible
          collapsedSize={0}
          onCollapse={() => {
            if (syncingConsoleRef.current) return
            if (projectId) localStorage.setItem(`slidev-console-open-${projectId}`, 'false')
            setConsoleVisibility({ projectId, open: false })
          }}
          onExpand={() => {
            if (syncingConsoleRef.current) return
            if (projectId) localStorage.setItem(`slidev-console-open-${projectId}`, 'true')
            setConsoleVisibility({ projectId, open: true })
          }}
          className="min-h-0 min-w-0 overflow-hidden"
        >
          {isConsoleOpen && console}
        </Panel>
      </PanelGroup>
    </>
  )
}
