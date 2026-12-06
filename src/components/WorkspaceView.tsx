import { WorkspacePanes } from './WorkspacePanes'
import { WorkspaceToolbar } from './WorkspaceToolbar'
import { WorkspaceTabBar } from './WorkspaceTabBar'
import { FileTree } from './FileTree'
import { EditorPane } from './EditorPane'
import { PreviewPool } from './PreviewPool'
import { isReportKind } from '../../shared/projectKinds'
import { ProcessConsole } from './ProcessConsole'
import { ExportDialog } from './ExportDialog'
import { ErrorBoundary } from './ErrorBoundary'
import { CollaborationBar } from './CollaborationBar'
import api from '../ipc-client'
import { processStore } from '../state/processStore'
import type { useWorkspaceModel } from '../hooks/useWorkspaceModel'

export function WorkspaceView({ model }: { model: ReturnType<typeof useWorkspaceModel> }) {
  const {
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
  } = model
  if (!currentTab) {
    return (
      <div className="flex flex-col items-center justify-center h-full bg-slate-950 text-slate-400">
        <p className="mb-4">Không có dự án nào đang mở</p>
        <button onClick={onGoHome} className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs">
          Quay về Dashboard
        </button>
      </div>
    )
  }

  return (
    <div className="flex flex-col h-full bg-slate-950 text-slate-100 overflow-hidden">
      <WorkspaceTabBar
        openTabs={openTabs}
        activeTabId={activeTabId}
        onSelectTab={(id) => {
          void Promise.resolve(editorRef.current?.flush())
            .then(() => onSelectTab(id))
            .catch((error) => setSourceToast(error.message))
        }}
        onCloseTab={(id) => {
          void Promise.resolve(editorRef.current?.flush())
            .then(() => onCloseTab(id))
            .catch((error) => setSourceToast(error.message))
        }}
        onGoHome={() => {
          void Promise.resolve(editorRef.current?.flush())
            .then(onGoHome)
            .catch((error) => setSourceToast(error.message))
        }}
      />

      <WorkspaceToolbar
        currentTab={currentTab}
        onUpdateTab={onUpdateTab}
        isFileTreeCollapsed={isFileTreeCollapsed}
        toggleFileTree={() => {
          const panel = fileTreePanelRef.current
          if (panel?.isCollapsed()) panel.expand()
          else panel?.collapse()
        }}
        collabStatus={collabStatus}
        handleChangeEntryFile={handleChangeEntryFile}
        isRecompiling={isRecompiling}
        restartDevServer={restartDevServer}
        recompileDevServer={recompileDevServer}
        stopDevServer={stopDevServer}
        startDevServer={startDevServer}
        setIsExportOpen={setIsExportOpen}
        isConsoleOpen={isConsoleOpen}
        setConsoleOpen={setConsoleOpen}
        onOpenSettings={() => {
          void Promise.resolve(editorRef.current?.flush())
            .then(onOpenSettings)
            .catch((error) => setSourceToast(error.message))
        }}
      />

      <CollaborationBar
        key={projectId}
        projectId={projectId}
        flush={async () => {
          await editorRef.current?.flush()
        }}
        onStatus={(status) => setCollab({ projectId, status })}
        onAccount={(login) => setCollabLogin(login)}
        onBusy={setCollabBusy}
        onReload={() => {
          setEditorReload((n) => n + 1)
          void refreshFileTree()
        }}
        onExport={() => setIsExportOpen(true)}
        onPreview={async (entry, file) => {
          onUpdateTab(projectId, {
            activeEntryFile: entry,
            ...(file ? { activeFilePath: `${projectPath}/${file}` } : {})
          })
          await startDevServer(entry)
        }}
      />
      {serverRestartNeeded && (
        <div className="flex items-center justify-between border-b border-amber-700/50 bg-amber-950/30 px-4 py-2 text-xs text-amber-200">
          <span>Cấu hình máy chủ đã thay đổi. Khởi động lại để áp dụng.</span>
          <button
            onClick={restartDevServer}
            className="rounded bg-amber-600 px-3 py-1 font-medium text-white hover:bg-amber-500"
          >
            Restart server
          </button>
        </div>
      )}

      <WorkspacePanes
        projectId={projectId}
        layout={layout}
        files={
          <>
            <FileTree
              key={projectId}
              rootPath={projectPath}
              nodes={fileTree}
              activeFilePath={currentTab.activeFilePath}
              onSelectFile={selectFile}
              onRefresh={refreshFileTree}
              flush={async () => {
                await editorRef.current?.flush()
              }}
              onRenamed={(from, to) => {
                if (currentTab.project.entryFiles.includes(from.slice(projectPath.length + 1))) {
                  void api.projects.list().then((projects) => {
                    const updated = projects.find((project) => project.id === projectId)
                    if (updated)
                      onUpdateTab(projectId, {
                        project: updated,
                        activeEntryFile:
                          currentTab.activeEntryFile === from.slice(projectPath.length + 1)
                            ? to.slice(projectPath.length + 1)
                            : currentTab.activeEntryFile
                      })
                  })
                  setServerRestartNeeded(true)
                }
              }}
            />
          </>
        }
        editor={
          <>
            <EditorPane
              ref={editorRef}
              projectRoot={projectPath}
              active={visible}
              readOnly={editorReadOnly}
              interactionLocked={collabBusy}
              reloadToken={editorReload}
              filePath={currentTab.activeFilePath}
              settings={settings.editor}
              appThemeId={effectiveThemeId}
              flashMs={settings.preview.sourceJump.flashMs}
              errorMarker={compileErrorMarker}
              onCursorChange={handleEditorCursorChange}
              onFileChange={selectFile}
            />
          </>
        }
        preview={
          <>
            <ErrorBoundary label="Preview">
              <PreviewPool
                tabs={openTabs.filter((tab) => !isReportKind(tab.project.kind))}
                visible={visible}
                projectId={projectId}
                ref={previewRef}
                url={currentTab.serverUrl}
                lanUrl={currentTab.lanUrl}
                status={currentTab.status}
                error={currentTab.error}
                compileError={processSnapshot.compileError}
                onGotoError={gotoCompileError}
                onDismissCompileError={dismissError}
                isRecompiling={isRecompiling}
                restoreSuffix={activeRestoreTarget?.suffix || null}
                restoreSlideNo={settings.preview.restoreSlideAfterRestart ? activeRestoreTarget?.slideNo || null : null}
                onRestoreComplete={restoreComplete}
                onRetry={retryServer}
                onOpenConsole={() => setConsoleOpen(true)}
                onSourceClick={handleSourceClick}
              />
            </ErrorBoundary>
          </>
        }
        console={
          <>
            <ProcessConsole
              projectId={projectId}
              onClear={() => projectId && processStore.clearLogs(projectId)}
              onClose={() => setConsoleOpen(false)}
            />
          </>
        }
      />

      {/* Export Dialog */}
      <ExportDialog
        isOpen={isExportOpen}
        onClose={() => setIsExportOpen(false)}
        collaborationProjectId={collabStatus ? projectId : undefined}
        projectPath={currentTab.project.path}
        entryFiles={collabStatus ? ['slides.md'] : currentTab.project.entryFiles}
        currentEntryFile={collabStatus ? 'slides.md' : currentTab.activeEntryFile}
        defaultFormat={settings.export.defaultFormat}
        defaultOptions={settings.export.defaultOptions}
        outputDir={settings.export.outputDir}
        openFolderAfterExport={settings.export.openFolderAfterExport}
      />
      {sourceToast && (
        <div className="fixed bottom-5 left-1/2 z-[70] -translate-x-1/2 rounded-xl border border-slate-700 bg-slate-900 px-4 py-2 text-xs text-slate-100 shadow-xl">
          {sourceToast}
        </div>
      )}
    </div>
  )
}
