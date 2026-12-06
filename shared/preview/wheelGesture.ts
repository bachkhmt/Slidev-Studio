export interface WheelGestureOptions {
  thresholdPx: number
  minDeltaPx: number
  gestureGapMs: number
  cooldownMs: number
  reboundFactor: number
}
export interface WheelSample {
  t: number
  dx: number
  dy: number
  deltaMode?: 0 | 1 | 2
  viewportHeight?: number
}
export const DEFAULT_WHEEL_OPTIONS: WheelGestureOptions = {
  thresholdPx: 75,
  minDeltaPx: 4,
  gestureGapMs: 140,
  cooldownMs: 200,
  reboundFactor: 1.6
}
export function createWheelGesture(
  options: Partial<WheelGestureOptions> = {},
  axisFilter: 'horizontal' | 'vertical' | 'both' = 'both'
) {
  const config = { ...DEFAULT_WHEEL_OPTIONS, ...options }
  let lastEvent = -Infinity,
    lastNavigation = -Infinity,
    previousDelta = 0,
    accumulated = 0,
    locked = false
  let axis: 'horizontal' | 'vertical' | undefined
  const deltaOf = (s: WheelSample) => {
    const scale = s.deltaMode === 1 ? 16 : s.deltaMode === 2 ? s.viewportHeight || 800 : 1
    return { dx: s.dx * scale, dy: s.dy * scale }
  }
  const isNewGesture = (s: WheelSample) => {
    const { dx, dy } = deltaOf(s)
    const delta = axis === 'horizontal' ? dx : dy
    return (
      s.t - lastEvent > config.gestureGapMs ||
      (locked &&
        Math.abs(delta) > config.reboundFactor * Math.abs(previousDelta) &&
        Math.abs(delta) >= config.thresholdPx / 2)
    )
  }
  return {
    isNewGesture,
    reset() {
      lastEvent = lastNavigation = -Infinity
      previousDelta = accumulated = 0
      locked = false
      axis = undefined
    },
    feed(s: WheelSample): -1 | 0 | 1 {
      const { dx, dy } = deltaOf(s)
      if (isNewGesture(s)) {
        accumulated = 0
        locked = false
        axis = undefined
      }
      lastEvent = s.t
      const dominant = Math.abs(dx) > Math.abs(dy) ? 'horizontal' : 'vertical'
      axis ||= dominant
      const delta = axis === 'horizontal' ? dx : dy
      const previous = previousDelta
      previousDelta = delta
      if (
        (axisFilter !== 'both' && dominant !== axisFilter) ||
        dominant !== axis ||
        Math.abs(delta) < config.minDeltaPx ||
        locked
      )
        return 0
      if (previous && Math.sign(previous) !== Math.sign(delta)) accumulated = 0
      accumulated += delta
      if (Math.abs(accumulated) < config.thresholdPx || s.t - lastNavigation < config.cooldownMs) return 0
      const direction = accumulated > 0 ? 1 : -1
      locked = true
      accumulated = 0
      lastNavigation = s.t
      return direction
    }
  }
}
