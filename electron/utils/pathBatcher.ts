/**
 * Debounces file-change notifications without dropping any: every path added during the
 * quiet window is delivered together, once, when the window closes.
 */
export function createPathBatcher(delayMs: number, emit: (paths: string[]) => void) {
  const pending = new Set<string>()
  let timer: ReturnType<typeof setTimeout> | undefined
  return {
    add(path: string) {
      pending.add(path)
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = undefined
        const paths = [...pending]
        pending.clear()
        if (paths.length) emit(paths)
      }, delayMs)
    },
    dispose() {
      if (timer) clearTimeout(timer)
      timer = undefined
      pending.clear()
    }
  }
}
