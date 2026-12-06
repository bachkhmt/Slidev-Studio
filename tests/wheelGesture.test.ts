import { describe, expect, it } from 'vitest'
import { createWheelGesture } from '../shared/preview/wheelGesture'
const swipe = (start: number) =>
  Array.from({ length: 68 }, (_, i) => ({ t: start + i * 16, dx: 0, dy: 90 * 0.965 ** i }))
describe('wheel gesture regression', () => {
  it('navigates once for a one-second momentum tail', () => {
    const gesture = createWheelGesture()
    expect(
      swipe(0)
        .map((sample) => gesture.feed(sample))
        .filter(Boolean)
    ).toEqual([1])
  })
  it('recognizes a fresh swipe after silence and a strong rebound', () => {
    const gesture = createWheelGesture()
    expect([...swipe(0), ...swipe(1600)].map((sample) => gesture.feed(sample)).filter(Boolean)).toEqual([1, 1])
    gesture.reset()
    expect([...swipe(0), { t: 1100, dx: 0, dy: 80 }].map((sample) => gesture.feed(sample)).filter(Boolean)).toEqual([
      1, 1
    ])
  })
  it('does not accumulate separated small gestures', () => {
    const gesture = createWheelGesture()
    expect(gesture.feed({ t: 0, dx: 0, dy: 60 })).toBe(0)
    expect(gesture.feed({ t: 5000, dx: 0, dy: 60 })).toBe(0)
  })
  it('handles mouse notches and line units', () => {
    const gesture = createWheelGesture()
    expect([0, 400, 800].map((t) => gesture.feed({ t, dx: 0, dy: 100 }))).toEqual([1, 1, 1])
    gesture.reset()
    expect([0, 60, 120].map((t) => gesture.feed({ t, dx: 0, dy: 100 }))).toEqual([1, 0, 0])
    gesture.reset()
    expect(gesture.feed({ t: 0, dx: 0, dy: 5, deltaMode: 1 })).toBe(1)
  })
  it('filters wrong axes and reverses accumulation before threshold', () => {
    const gesture = createWheelGesture({}, 'vertical')
    expect(gesture.feed({ t: 0, dx: 100, dy: 0 })).toBe(0)
    expect(gesture.feed({ t: 400, dx: 0, dy: 40 })).toBe(0)
    expect(gesture.feed({ t: 416, dx: 0, dy: -40 })).toBe(0)
    expect(gesture.feed({ t: 432, dx: 0, dy: -40 })).toBe(-1)
  })
})
