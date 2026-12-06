import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import api from '../ipc-client'
import type { OpenTab } from '../pages/ProjectWorkspace'
import type { PreviewPaneHandle } from '../components/PreviewPane'
type Restore = { projectId: string; suffix?: string; slideNo?: number }
export function useDevServer(
  tab: OpenTab | undefined,
  onUpdateTab: (id: string, update: Partial<OpenTab>) => void,
  previewRef: RefObject<PreviewPaneHandle>,
  restoreSlide: boolean,
  onRestartComplete: () => void
) {
  const [restoreTarget, setRestoreTarget] = useState<Restore | null>(null)
  const [isRecompiling, setIsRecompiling] = useState(false)
  const pendingRestoreRef = useRef<Restore | null>(null)
  const projectId = tab?.project.id,
    projectPath = tab?.project.path,
    entry = tab?.activeEntryFile
  const runServerAction = useCallback(
    async (action: 'start' | 'restart' | 'recompile', entryOverride?: string) => {
      if (!projectId || !projectPath || !entry) return
      if (action !== 'start') {
        const slideNo = previewRef.current?.getCurrentSlideNo(),
          suffix = previewRef.current?.getCurrentSuffix() || undefined
        pendingRestoreRef.current = restoreSlide && slideNo ? { projectId, slideNo, suffix } : null
        setRestoreTarget(null)
      }
      if (action === 'recompile') setIsRecompiling(true)
      onUpdateTab(projectId, { status: 'starting', error: undefined })
      try {
        const result = await api.process[action](projectId, projectPath, entryOverride || entry)
        onUpdateTab(projectId, {
          status: 'running',
          serverPort: result.port,
          serverUrl: result.url,
          lanUrl: result.lanUrl,
          error: undefined
        })
        if (action === 'restart') onRestartComplete()
      } catch (error) {
        pendingRestoreRef.current = null
        setRestoreTarget(null)
        onUpdateTab(projectId, { status: 'error', error: (error as Error).message || 'Không thể khởi chạy Slidev' })
      } finally {
        if (action === 'recompile') setIsRecompiling(false)
      }
    },
    [projectId, projectPath, entry, previewRef, restoreSlide, onUpdateTab, onRestartComplete]
  )
  useEffect(() => {
    if (tab?.status === 'running' && pendingRestoreRef.current?.projectId === projectId) {
      setRestoreTarget(pendingRestoreRef.current)
      pendingRestoreRef.current = null
    }
  }, [tab?.status, projectId])
  const startDevServer = useCallback((entry?: string) => runServerAction('start', entry), [runServerAction])
  const restartDevServer = useCallback(() => runServerAction('restart'), [runServerAction])
  const recompileDevServer = useCallback(() => runServerAction('recompile'), [runServerAction])
  const stopDevServer = useCallback(async () => {
    if (!projectId) return
    if (await api.process.stop(projectId)) onUpdateTab(projectId, { status: 'stopped' })
  }, [projectId, onUpdateTab])
  const restoreComplete = useCallback(
    () => setRestoreTarget((value) => (value?.projectId === projectId ? null : value)),
    [projectId]
  )
  return {
    startDevServer,
    restartDevServer,
    recompileDevServer,
    stopDevServer,
    isRecompiling,
    restoreComplete,
    activeRestoreTarget: restoreTarget?.projectId === projectId ? restoreTarget : null
  }
}
