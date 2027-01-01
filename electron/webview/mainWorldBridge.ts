import { webFrame } from 'electron'
import { sanitizeRoutes, type SlidevRoutes } from '../../shared/preview/routes'
export { sanitizeRoutes }
// Keep a bounded, self-contained main-world bridge. webFrame executes this self-contained
// expression in the page world, returning only bounded primitive metadata.
export async function readSlidevRoutes(): Promise<SlidevRoutes | null> {
  try {
    return sanitizeRoutes(
      await webFrame.executeJavaScript(`(async () => {
      const router = document.querySelector('#app')?.__vue_app__?.config?.globalProperties?.$router;
      let source = router?.getRoutes?.() || [];
      // Slidev 53 uses one /:no Vue route; slide metadata lives in this same-origin virtual module.
      if (!source.some(r => Number(r.meta?.slide?.no) > 0)) {
        try { source = (await import('/@slidev/slides')).slides.value || [] } catch { return null }
      }
      return source.slice(0, 5000).map(r => ({ no: Number(r.meta?.slide?.no), start: Number(r.meta?.slide?.start) + 1, filepath: typeof r.meta?.slide?.filepath === 'string' ? r.meta.slide.filepath.slice(0, 500) : undefined })) || null;
    })()`)
    )
  } catch {
    return null
  }
}
export async function pushSlidevRoute(no: number): Promise<boolean> {
  if (!Number.isInteger(no) || no < 1 || no > 100000) return false
  try {
    return await webFrame.executeJavaScript(`(async () => {
      const router = document.querySelector('#app')?.__vue_app__?.config?.globalProperties?.$router;
      if (!router?.push) return false;
      try {
        const query = router.currentRoute?.value?.query;
        await router.push(query && Object.keys(query).length ? { path: '/' + ${no}, query } : '/' + ${no});
        return true;
      } catch { return false }
    })()`)
  } catch {
    return false
  }
}
