export interface SlidevRouteInfo {
  no: number
  start?: number
  filepath?: string
}
export interface SlidevRoutes {
  routes: SlidevRouteInfo[]
  total: number
}
export function sanitizeRoutes(raw: unknown): SlidevRoutes | null {
  if (!Array.isArray(raw)) return null
  const routes: SlidevRouteInfo[] = []
  const numbers = new Set<number>()
  for (const value of raw.slice(0, 5000)) {
    if (!value || typeof value !== 'object') continue
    const no = Number(value.no),
      start = Number(value.start)
    if (!Number.isInteger(no) || no < 1 || no > 100000 || numbers.has(no)) continue
    numbers.add(no)
    routes.push({
      no,
      start: Number.isInteger(start) && start > 0 ? start : undefined,
      filepath:
        typeof value.filepath === 'string' && value.filepath.length <= 500 && !value.filepath.includes('\0')
          ? value.filepath
          : undefined
    })
  }
  return routes.length ? { routes, total: Math.max(...routes.map((route) => route.no)) } : null
}
