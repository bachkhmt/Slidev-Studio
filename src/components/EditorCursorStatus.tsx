import { memo, useSyncExternalStore } from 'react'
export function createCursorStore() {
  let position = { line: 1, col: 1 }
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => position,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    set: (line: number, col: number) => {
      if (position.line === line && position.col === col) return
      position = { line, col }
      for (const listener of listeners) listener()
    }
  }
}
export const EditorCursorStatus = memo(({ store }: { store: ReturnType<typeof createCursorStore> }) => {
  const position = useSyncExternalStore(store.subscribe, store.getSnapshot)
  return (
    <span>
      Dòng {position.line}, Cột {position.col}
    </span>
  )
})
