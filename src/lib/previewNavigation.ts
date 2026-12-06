export interface PreviewNavigationInput {
  guestReady: boolean
  status: string
  url?: string
  loadedUrl: string
  assignedUrl: string
  previousMode: string
  navMode: string
  currentSlide: number
  restoreSlideNo?: number | null
  restoreSuffix?: string | null
}
export function presenterUrl(root: string, slide: number): string {
  const url = new URL(root)
  url.pathname = `/presenter/${Math.max(1, Math.floor(slide || 1))}`
  url.hash = ''
  return url.toString()
}
function previewUrl(root: string, suffix: string): string {
  const url = new URL(suffix, `${new URL(root).origin}/`)
  // Overview and presenter routes require this query when Slidev uses --remote.
  const password = new URL(root).searchParams.get('password')
  if (password !== null) url.searchParams.set('password', password)
  return url.toString()
}
export function previewSuffix(value: string): string {
  const url = new URL(value)
  // Tab restoration must never persist a remote password in localStorage.
  url.searchParams.delete('password')
  return `${url.pathname}${url.search}${url.hash}`
}
export function decidePreviewNavigation(input: PreviewNavigationInput) {
  const root = (input.url || '').replace(/\/$/, '')
  if (!root) return { action: 'none' as const, nextUrl: '', nextLoadedUrl: input.loadedUrl }
  const modeChanged = input.previousMode !== input.navMode
  const routeModeChanged = (input.previousMode === 'paged') !== (input.navMode === 'paged')
  const slide = Math.max(1, input.restoreSlideNo || input.currentSlide || 1)
  const nextUrl =
    !modeChanged && input.navMode === 'paged' && input.restoreSuffix
      ? previewUrl(root, input.restoreSuffix.startsWith('/') ? input.restoreSuffix : `/${input.restoreSuffix}`)
      : input.navMode === 'paged'
        ? previewUrl(root, `/${slide}`)
        : previewUrl(root, `/overview?mode=preview&slideNo=${slide}`)
  const assign =
    input.guestReady &&
    input.status === 'running' &&
    !!root &&
    (input.loadedUrl !== input.url || !input.assignedUrl || (routeModeChanged && input.assignedUrl !== nextUrl))
  return {
    action: assign ? ('assign' as const) : ('none' as const),
    nextUrl,
    nextLoadedUrl: assign ? input.url! : input.loadedUrl
  }
}
