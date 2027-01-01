import React, { forwardRef, useCallback, useEffect, useRef, useState } from 'react'
import { PreviewPane, type PreviewPaneHandle, type PreviewPaneProps } from './PreviewPane'
import type { OpenTab } from '../pages/ProjectWorkspace'
import { useProcessSnapshot } from '../state/processStore'
type Props = PreviewPaneProps & { tabs: OpenTab[]; projectId: string; visible: boolean }
export const PreviewPool = forwardRef<PreviewPaneHandle, Props>((props, ref) => {
  const [recent, setRecent] = useState<string[]>([])
  const positions = useRef(new Map<string, number>())
  const ids = React.useMemo(
    () =>
      [
        props.projectId,
        ...recent.filter((id) => id !== props.projectId && props.tabs.some((t) => t.project.id === id))
      ].slice(0, 2),
    [props.projectId, props.tabs, recent]
  )
  const idKey = ids.join('|')
  useEffect(() => {
    setRecent((old) => (old.join('|') === idKey ? old : ids))
    for (const id of positions.current.keys())
      if (!props.tabs.some((t) => t.project.id === id)) positions.current.delete(id)
  }, [idKey, props.tabs, ids])
  const rememberPosition = useCallback((id: string, no: number) => {
    positions.current.set(id, no)
  }, [])
  const clearPosition = useCallback((id: string) => {
    positions.current.delete(id)
  }, [])
  return (
    <div className="relative h-full w-full">
      {ids.map((id) => {
        const tab = props.tabs.find((t) => t.project.id === id)
        if (!tab) return null
        return (
          <Slot
            key={id}
            tab={tab}
            selected={id === props.projectId}
            visible={props.visible}
            paneRef={id === props.projectId ? ref : undefined}
            props={props}
            position={positions.current.get(id)}
            rememberPosition={rememberPosition}
            clearPosition={clearPosition}
          />
        )
      })}
    </div>
  )
})
function Slot({
  tab,
  selected,
  visible,
  paneRef,
  props,
  position,
  rememberPosition,
  clearPosition
}: {
  tab: OpenTab
  selected: boolean
  visible: boolean
  paneRef: any
  props: Props
  position?: number
  rememberPosition: (id: string, no: number) => void
  clearPosition: (id: string) => void
}) {
  const { status, compileError } = useProcessSnapshot(tab.project.id, false)
  const effectiveStatus = selected ? props.status : status?.status || tab.status
  // If a server restarts with restoreSlideAfterRestart disabled (restoreSlideNo explicitly null),
  // clear the cached pool position so it cannot override the user's preference.
  useEffect(() => {
    if (selected && effectiveStatus === 'starting' && props.restoreSlideNo === null) {
      clearPosition(tab.project.id)
    }
  }, [selected, effectiveStatus, props.restoreSlideNo, clearPosition, tab.project.id])
  const onPositionChange = useCallback(
    (no: number) => rememberPosition(tab.project.id, no),
    [rememberPosition, tab.project.id]
  )
  const base = selected
    ? props
    : {
        ...props,
        projectId: tab.project.id,
        url: status?.url || tab.serverUrl,
        lanUrl: status?.lanUrl,
        status: status?.status || tab.status,
        error: status?.error,
        compileError,
        restoreSuffix: null,
        restoreSlideNo: position || null,
        onSourceClick: undefined,
        onRestoreComplete: undefined
      }
  return (
    <div className={selected ? 'h-full w-full' : 'hidden'}>
      <PreviewPane
        {...base}
        ref={paneRef}
        active={selected && visible}
        onPositionChange={onPositionChange}
        restoreSlideNo={selected ? base.restoreSlideNo : base.restoreSlideNo || position || null}
      />
    </div>
  )
}
PreviewPool.displayName = 'PreviewPool'
