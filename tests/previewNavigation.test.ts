import { describe, expect, it } from 'vitest'
import { decidePreviewNavigation, presenterUrl, previewSuffix } from '../src/lib/previewNavigation'
const input = {
  guestReady: true,
  status: 'running',
  url: 'http://localhost:3030',
  loadedUrl: 'http://localhost:3030',
  assignedUrl: 'http://localhost:3030/7',
  previousMode: 'paged',
  navMode: 'paged',
  currentSlide: 7
}
describe('preview lifecycle navigation', () => {
  it('keeps idle tabs without a server URL renderable', () => {
    expect(decidePreviewNavigation({ ...input, url: undefined, status: 'idle' }).action).toBe('none')
  })
  it('opens the actual Slidev presenter route and preserves remote query parameters', () => {
    expect(presenterUrl('http://localhost:3030/', 7)).toBe('http://localhost:3030/presenter/7')
    expect(presenterUrl('http://localhost:3030/?password=secret#old', 2)).toBe(
      'http://localhost:3030/presenter/2?password=secret'
    )
  })
  it('authenticates overview routes while omitting passwords from saved tab state', () => {
    expect(
      decidePreviewNavigation({ ...input, url: 'http://localhost:3030/?password=a%26b', navMode: 'scroll-vertical' })
        .nextUrl
    ).toBe('http://localhost:3030/overview?mode=preview&slideNo=7&password=a%26b')
    expect(previewSuffix('http://localhost:3030/7?password=a%26b&clicks=2#note')).toBe('/7?clicks=2#note')
  })
  it('does not assign src again for unchanged URL and mode', () =>
    expect(decidePreviewNavigation(input).action).toBe('none'))
  it('assigns first attachment and new servers with project-specific slide', () => {
    expect(decidePreviewNavigation({ ...input, assignedUrl: '' })).toMatchObject({
      action: 'assign',
      nextUrl: 'http://localhost:3030/7'
    })
    expect(decidePreviewNavigation({ ...input, url: 'http://localhost:3031', currentSlide: 1 })).toMatchObject({
      action: 'assign',
      nextUrl: 'http://localhost:3031/1'
    })
  })
  it('switches overview mode and restores paged suffix once', () => {
    expect(decidePreviewNavigation({ ...input, navMode: 'scroll-vertical' })).toMatchObject({
      action: 'assign',
      nextUrl: 'http://localhost:3030/overview?mode=preview&slideNo=7'
    })
    expect(decidePreviewNavigation({ ...input, assignedUrl: '', restoreSuffix: '/5?clicks=2' })).toMatchObject({
      nextUrl: 'http://localhost:3030/5?clicks=2'
    })
  })
  it('switches between vertical and horizontal scroll without reloading overview', () => {
    expect(
      decidePreviewNavigation({
        ...input,
        assignedUrl: 'http://localhost:3030/overview?mode=preview&slideNo=2',
        previousMode: 'scroll-vertical',
        navMode: 'scroll-horizontal',
        currentSlide: 5
      }).action
    ).toBe('none')
  })
})
