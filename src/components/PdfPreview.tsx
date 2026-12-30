import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { getDocument, PDFWorker, type PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import PdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker'
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from 'lucide-react'
import type { SyncPoint } from '../../shared/reports'
import type { PreviewNavMode } from '../../shared/preview-bridge'
import { PreviewModeControls } from './PreviewModeControls'

const PAGE_PADDING = 16
const MIN_ZOOM = 0.5
const MAX_ZOOM = 2

interface PdfPage {
  documentPage: PDFPageProxy
  width: number
  height: number
}

interface ZoomAnchor {
  page: number
  x: number
  y: number
  fractionX: number
  fractionY: number
}

function PdfPageCanvas({
  documentPage,
  scale,
  onError
}: {
  documentPage: PDFPageProxy
  scale: number
  onError: (message: string) => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const element = canvas.current
    if (!element) return
    let cancelled = false
    const viewport = documentPage.getViewport({ scale })
    const ratio = Math.min(window.devicePixelRatio || 1, 2, 4096 / Math.max(viewport.width, viewport.height))
    element.width = Math.ceil(viewport.width * ratio)
    element.height = Math.ceil(viewport.height * ratio)
    const render = documentPage.render({ canvas: element, viewport, transform: [ratio, 0, 0, ratio, 0, 0] })
    void render.promise.catch((reason: Error) => {
      if (cancelled || reason.name === 'RenderingCancelledException') return
      onError(reason.message)
    })
    return () => {
      cancelled = true
      render.cancel()
    }
  }, [documentPage, onError, scale])

  return <canvas ref={canvas} aria-label="Xem trước báo cáo PDF" className="block h-full w-full" />
}

export function PdfPreview({
  data,
  target,
  onSource
}: {
  data: Uint8Array | null
  target?: SyncPoint
  onSource?: (page: number, x: number, y: number) => void
}) {
  const container = useRef<HTMLDivElement>(null)
  const pageList = useRef<HTMLDivElement>(null)
  const currentPage = useRef(1)
  const zoomAnchor = useRef<ZoomAnchor | null>(null)
  const preservedScrollRef = useRef<{ page: number; offsetX: number; offsetY: number } | null>(null)
  const scrollFrame = useRef(0)
  const resizeFrame = useRef(0)
  const docGeneration = useRef(0)
  const activeLoadingRef = useRef<ReturnType<typeof getDocument> | null>(null)
  const retiredRef = useRef<Array<ReturnType<typeof getDocument>>>([])
  const workerRef = useRef<{ worker: PDFWorker; port: Worker } | null>(null)
  const [pages, setPages] = useState<PdfPage[]>([])
  const [page, setPage] = useState(1)
  const [mode, setMode] = useState<PreviewNavMode>('paged')
  const [zoom, setZoom] = useState(1)
  const [width, setWidth] = useState(600)
  const [nearby, setNearby] = useState<Set<number>>(new Set())
  const [error, setError] = useState('')
  const horizontal = mode === 'scroll-horizontal'

  const selectPage = useCallback((number: number) => {
    currentPage.current = number
    setPage(number)
  }, [])

  // Keep a single persistent PDF.js worker per mounted preview to avoid worker churn and destroy races on recompile.
  useEffect(() => {
    return () => {
      const loading = activeLoadingRef.current
      activeLoadingRef.current = null
      const bundle = workerRef.current
      workerRef.current = null
      const cleanupWorker = () => {
        bundle?.worker.destroy()
        bundle?.port.terminate()
      }
      if (loading)
        void loading
          .destroy()
          .catch(() => {})
          .finally(cleanupWorker)
      else cleanupWorker()
    }
  }, [])

  useEffect(() => {
    const element = container.current
    if (!element) return
    const measure = () => {
      if (element.clientWidth) setWidth(element.clientWidth)
    }
    measure()
    const observer = new ResizeObserver(() => {
      if (resizeFrame.current) cancelAnimationFrame(resizeFrame.current)
      resizeFrame.current = requestAnimationFrame(() => {
        resizeFrame.current = 0
        measure()
      })
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
      if (resizeFrame.current) cancelAnimationFrame(resizeFrame.current)
      resizeFrame.current = 0
    }
  }, [])

  useEffect(() => {
    const gen = ++docGeneration.current
    if (!data) {
      setPages([])
      setError('')
      const previous = activeLoadingRef.current
      activeLoadingRef.current = null
      if (previous) void previous.destroy().catch(() => {})
      return
    }
    if (!workerRef.current) {
      const port = new PdfWorker()
      // PDF.js's generated declaration narrows port to null despite accepting a Worker at runtime.
      const worker = new PDFWorker({ port: port as any })
      workerRef.current = { worker, port }
    }
    const { worker } = workerRef.current
    const loading = getDocument({ data: new Uint8Array(data), worker, isEvalSupported: false, useSystemFonts: true })
    let active = true
    void loading.promise
      .then(async (document) => {
        const nextPages = await Promise.all(
          Array.from({ length: document.numPages }, async (_, index) => {
            const documentPage = await document.getPage(index + 1)
            const { width, height } = documentPage.getViewport({ scale: 1 })
            return { documentPage, width, height }
          })
        )
        if (!active || gen !== docGeneration.current) {
          void loading.destroy().catch(() => {})
          return
        }
        // Snapshot sub-page scroll offset before swapping in the newly compiled pages (double-buffered, no blank flash).
        const viewport = container.current
        const currentEl = pageList.current?.querySelector<HTMLElement>(`[data-pdf-page="${currentPage.current}"]`)
        if (viewport && currentEl) {
          const vpRect = viewport.getBoundingClientRect()
          const pageRect = currentEl.getBoundingClientRect()
          preservedScrollRef.current = {
            page: Math.min(currentPage.current, document.numPages),
            offsetX: vpRect.left + PAGE_PADDING - pageRect.left,
            offsetY: vpRect.top + PAGE_PADDING - pageRect.top
          }
        }
        const previousLoading = activeLoadingRef.current
        activeLoadingRef.current = loading
        setError('')
        setPages(nextPages)
        selectPage(Math.min(currentPage.current, document.numPages))
        if (previousLoading && previousLoading !== loading) retiredRef.current.push(previousLoading)
      })
      .catch((reason: Error) => {
        if (active && gen === docGeneration.current) setError(reason.message)
      })
    return () => {
      active = false
      if (activeLoadingRef.current !== loading) {
        void loading.destroy().catch(() => {})
      }
    }
  }, [data, selectPage])

  // Child canvas effects run first, so old renders are cancelled before their document is destroyed.
  useEffect(() => {
    for (const old of retiredRef.current.splice(0)) void old.destroy().catch(() => {})
  }, [pages])

  const handleCanvasError = useCallback((message: string) => {
    setError(message)
  }, [])

  const getPageElement = useCallback(
    (number: number) => pageList.current?.querySelector<HTMLElement>(`[data-pdf-page="${number}"]`),
    []
  )

  const scrollToPage = useCallback(
    (number: number, offsetX = 0, offsetY = 0) => {
      const viewport = container.current
      const target = getPageElement(number)
      if (!viewport || !target) return
      const bounds = viewport.getBoundingClientRect()
      const rect = target.getBoundingClientRect()
      viewport.scrollBy({
        left: rect.left - bounds.left - PAGE_PADDING + offsetX,
        top: rect.top - bounds.top - PAGE_PADDING + offsetY
      })
    },
    [getPageElement]
  )

  useLayoutEffect(() => {
    const preserved = preservedScrollRef.current
    preservedScrollRef.current = null
    if (preserved) {
      scrollToPage(preserved.page, preserved.offsetX, preserved.offsetY)
    } else {
      scrollToPage(currentPage.current)
    }
  }, [mode, pages, scrollToPage])

  useLayoutEffect(() => {
    if (mode === 'paged') container.current?.scrollTo(0, 0)
  }, [page, mode])

  useEffect(() => {
    const root = container.current
    if (!root || !pageList.current || mode === 'paged') return
    setNearby(new Set())
    const observer = new IntersectionObserver(
      (entries) => {
        setNearby((previous) => {
          const next = new Set(previous)
          for (const entry of entries) {
            const number = Number((entry.target as HTMLElement).dataset.pdfPage)
            if (entry.isIntersecting) next.add(number)
            else next.delete(number)
          }
          return next
        })
      },
      { root, rootMargin: '200px' }
    )
    for (const element of pageList.current.children) observer.observe(element)
    return () => observer.disconnect()
  }, [mode, pages])

  const handleScroll = () => {
    if (mode === 'paged' || scrollFrame.current) return
    scrollFrame.current = requestAnimationFrame(() => {
      scrollFrame.current = 0
      const viewport = container.current?.getBoundingClientRect()
      if (!viewport || !pageList.current) return
      let best = currentPage.current
      let bestOverlap = 0
      for (const element of pageList.current.children as HTMLCollectionOf<HTMLElement>) {
        const rect = element.getBoundingClientRect()
        const overlap = horizontal
          ? Math.min(rect.right, viewport.right) - Math.max(rect.left, viewport.left)
          : Math.min(rect.bottom, viewport.bottom) - Math.max(rect.top, viewport.top)
        if (overlap > bestOverlap) {
          bestOverlap = overlap
          best = Number(element.dataset.pdfPage)
        }
      }
      if (best !== currentPage.current) selectPage(best)
    })
  }

  useEffect(
    () => () => {
      cancelAnimationFrame(scrollFrame.current)
      scrollFrame.current = 0
    },
    [mode, pages]
  )

  const changeZoom = useCallback(
    (value: number, point?: { x: number; y: number; target: EventTarget | null }) => {
      if (value === zoom || !pages.length) return
      const viewport = container.current?.getBoundingClientRect()
      const hoveredPage = point?.target instanceof Element ? point.target.closest<HTMLElement>('[data-pdf-page]') : null
      const target = hoveredPage || getPageElement(currentPage.current)
      if (viewport && target) {
        const rect = target.getBoundingClientRect()
        const x = point?.x ?? viewport.left + viewport.width / 2
        const y = point?.y ?? viewport.top + viewport.height / 2
        zoomAnchor.current = {
          page: Number(target.dataset.pdfPage),
          x,
          y,
          fractionX: (x - rect.left) / rect.width,
          fractionY: (y - rect.top) / rect.height
        }
      }
      setZoom(value)
    },
    [getPageElement, pages.length, zoom]
  )

  useLayoutEffect(() => {
    const anchor = zoomAnchor.current
    zoomAnchor.current = null
    if (!anchor) return
    const rect = getPageElement(anchor.page)?.getBoundingClientRect()
    if (rect) {
      container.current?.scrollBy({
        left: rect.left + rect.width * anchor.fractionX - anchor.x,
        top: rect.top + rect.height * anchor.fractionY - anchor.y
      })
    }
  }, [zoom, getPageElement])

  const stepZoom = useCallback(
    (direction: number, point?: { x: number; y: number; target: EventTarget | null }) => {
      const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round((zoom + direction * 0.1) * 100) / 100))
      changeZoom(next, point)
    },
    [changeZoom, zoom]
  )

  useEffect(() => {
    const element = container.current
    if (!element) return
    const handleWheel = (event: WheelEvent) => {
      if (event.ctrlKey) {
        event.preventDefault()
        if (event.deltaY) {
          stepZoom(-Math.sign(event.deltaY), { x: event.clientX, y: event.clientY, target: event.target })
        }
      } else if (horizontal && !event.shiftKey && !event.deltaX && event.deltaY) {
        event.preventDefault()
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientWidth : 1
        element.scrollLeft += event.deltaY * unit
      }
    }
    element.addEventListener('wheel', handleWheel, { passive: false })
    return () => element.removeEventListener('wheel', handleWheel)
  }, [horizontal, stepZoom])

  const goToPage = (number: number) => {
    selectPage(number)
    if (mode !== 'paged') scrollToPage(number)
  }

  const [highlight, setHighlight] = useState<SyncPoint>()
  useEffect(() => {
    if (!target || !pages[target.page - 1]) {
      setHighlight(undefined)
      return
    }
    selectPage(target.page)
    setHighlight(target)
    const clear = setTimeout(() => setHighlight(undefined), 2200)
    return () => clearTimeout(clear)
  }, [target, pages, selectPage])
  useLayoutEffect(() => {
    if (!highlight || page !== highlight.page || !pages[page - 1]) return
    const el = getPageElement(page),
      panel = container.current
    if (!el || !panel) return
    const scale = el.getBoundingClientRect().width / pages[page - 1].width
    scrollToPage(page, highlight.x * scale - panel.clientWidth / 2, highlight.y * scale - panel.clientHeight / 2)
  }, [highlight, page, pages, scrollToPage, getPageElement])
  const displayedPages = mode === 'paged' ? pages.slice(page - 1, page) : pages

  return (
    <div className="flex h-full min-h-0 flex-col bg-slate-800">
      <div className="app-chrome flex flex-wrap items-center justify-between gap-2 border-b border-slate-700 bg-slate-900 px-3 py-2 text-xs">
        <div className="flex items-center gap-2">
          <button title="Trang PDF trước" disabled={!pages.length || page <= 1} onClick={() => goToPage(page - 1)}>
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="whitespace-nowrap" aria-live="polite">
            Trang {pages.length ? page : 0} / {pages.length}
          </span>
          <button
            title="Trang PDF sau"
            disabled={!pages.length || page >= pages.length}
            onClick={() => goToPage(page + 1)}
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <PreviewModeControls mode={mode} onChange={setMode} />
        </div>
        <div className="flex items-center gap-2">
          <button title="Thu nhỏ PDF" disabled={!pages.length || zoom <= MIN_ZOOM} onClick={() => stepZoom(-1)}>
            <ZoomOut className="h-4 w-4" />
          </button>
          <button onClick={() => changeZoom(1)} title="Vừa chiều rộng PDF" disabled={!pages.length}>
            {Math.round(zoom * 100)}%
          </button>
          <button title="Phóng to PDF" disabled={!pages.length || zoom >= MAX_ZOOM} onClick={() => stepZoom(1)}>
            <ZoomIn className="h-4 w-4" />
          </button>
        </div>
      </div>
      <div
        ref={container}
        role="region"
        aria-label="Bản xem trước PDF"
        tabIndex={0}
        onScroll={handleScroll}
        className="min-h-0 flex-1 overflow-auto"
      >
        {error ? (
          <p role="alert" className="p-4 text-sm text-rose-300">
            Không mở được PDF: {error}
          </p>
        ) : !data ? (
          <p className="p-8 text-center text-sm text-slate-400">Biên dịch báo cáo để xem PDF tại đây.</p>
        ) : (
          <div
            ref={pageList}
            className={`flex w-max min-w-full gap-4 p-4 ${horizontal ? 'items-start' : 'flex-col items-center'}`}
          >
            {displayedPages.map(({ documentPage, width: originalWidth, height }) => {
              const number = documentPage.pageNumber
              const scale = (Math.max(1, width - PAGE_PADDING * 2) / originalWidth) * zoom
              return (
                <div
                  key={number}
                  data-pdf-page={number}
                  style={{ width: originalWidth * scale, height: height * scale }}
                  title={onSource ? 'Nhấp đúp để tới mã nguồn' : undefined}
                  onDoubleClick={
                    onSource
                      ? (event) => {
                          const rect = event.currentTarget.getBoundingClientRect()
                          onSource(number, (event.clientX - rect.left) / scale, (event.clientY - rect.top) / scale)
                        }
                      : undefined
                  }
                  className="relative shrink-0 bg-white shadow-xl"
                >
                  {highlight?.page === number && (
                    <div
                      aria-label="Vị trí SyncTeX"
                      className="pointer-events-none absolute inset-x-0 z-10 border-l-4 border-emerald-500 bg-emerald-400/30"
                      style={{ top: Math.max(0, (highlight.y - 12) * scale), height: Math.max(10, 16 * scale) }}
                    />
                  )}
                  {(number === page || nearby.has(number)) && (
                    <PdfPageCanvas documentPage={documentPage} scale={scale} onError={handleCanvasError} />
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
