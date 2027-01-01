import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import {
  RotateCw,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
  Presentation,
  AlertCircle,
  Loader2,
  ZoomIn,
  ZoomOut
} from 'lucide-react'
import type { ProcessStatusType } from '../ipc-client'
import { PreviewModeControls } from './PreviewModeControls'
import { useSettings } from '../settings/SettingsContext'
import { getTheme } from '../themes/registry'
import {
  validateSourceClickPayload,
  type SourceClickPayload,
  type PreviewCapabilities
} from '../../shared/preview-bridge'
import { decidePreviewNavigation, presenterUrl, previewSuffix } from '../lib/previewNavigation'
import { bump, isPreviewDebug, previewStats } from '../lib/previewDebug'

export interface PreviewPaneProps {
  projectId: string
  active?: boolean
  onPositionChange?: (no: number) => void
  url?: string
  lanUrl?: string
  status: ProcessStatusType
  error?: string
  compileError?: { summary: string; raw: string; file?: string; line?: number; column?: number; slideNo?: number }
  isRecompiling?: boolean
  restoreSuffix?: string | null
  restoreSlideNo?: number | null
  onRestoreComplete?: () => void
  onRetry: () => void
  onOpenConsole: () => void
  onGotoError?: () => void
  onDismissCompileError?: () => void
  onSourceClick?: (payload: SourceClickPayload) => void
}

export interface PreviewPaneHandle {
  getCurrentSuffix: () => string | null
  getCurrentSlideNo: () => number
  goto: (slideNo: number) => void
}

const previewMemory = new Map<string, { slide: number; total: number; zoom: number }>()

export const PreviewPane = React.memo(
  forwardRef<PreviewPaneHandle, PreviewPaneProps>(
    (
      {
        projectId,
        active = true,
        onPositionChange,
        url,
        lanUrl,
        status,
        error,
        compileError,
        isRecompiling = false,
        restoreSuffix,
        restoreSlideNo,
        onRestoreComplete,
        onRetry,
        onOpenConsole,
        onGotoError,
        onDismissCompileError,
        onSourceClick
      },
      ref
    ) => {
      const [guest, setGuest] = useState<any>(null)
      const webviewRef = useRef<any>(null)
      webviewRef.current = guest
      const domReadyRef = useRef(false)
      const { settings, effectiveThemeId, update } = useSettings()
      const [preloadPath, setPreloadPath] = useState('')
      const memory = previewMemory.get(projectId)
      const [currentSlide, setCurrentSlide] = useState({ no: memory?.slide || 1, total: memory?.total || 1 })
      const [zoomFactor, setZoomFactor] = useState(memory?.zoom || 1)
      const changeZoom = useCallback((direction: -1 | 1) => {
        setZoomFactor((value) => Math.min(2.5, Math.max(0.5, Math.round((value + direction * 0.1) * 100) / 100)))
      }, [])
      const [capabilities, setCapabilities] = useState<PreviewCapabilities | null>(null)
      const [loadError, setLoadError] = useState<string | null>(null)
      const previousModeRef = useRef(settings.preview.navMode)
      const loadedUrlRef = useRef('')
      const assignedUrlRef = useRef('')
      const sentConfigRef = useRef('')
      const navigationVersion = useRef(0)
      const theme = getTheme(effectiveThemeId)
      const currentSlideRef = useRef(currentSlide.no)
      currentSlideRef.current = currentSlide.no
      const config = {
        ...settings.preview,
        zoomFactor,
        appThemeKind: theme.kind,
        appThemeBg: theme.bg,
        sourceJumpEnabled: settings.preview.sourceJump.enabled,
        sourceJumpTrigger: settings.preview.sourceJump.trigger
      }
      const configKey = JSON.stringify(config)
      const latestRef = useRef({ config, configKey, url, active, onSourceClick, onRestoreComplete, onPositionChange })
      latestRef.current = { config, configKey, url, active, onSourceClick, onRestoreComplete, onPositionChange }

      useEffect(() => {
        previewMemory.set(projectId, { slide: currentSlide.no, total: currentSlide.total, zoom: zoomFactor })
      }, [projectId, currentSlide, zoomFactor])
      useEffect(() => {
        let cancelled = false
        void window.api.preview.getPreloadPath().then((value) => {
          if (!cancelled) setPreloadPath(value)
        })
        return () => {
          cancelled = true
        }
      }, [])

      useImperativeHandle(
        ref,
        () => ({
          getCurrentSuffix: () => {
            try {
              return previewSuffix(webviewRef.current?.getURL?.())
            } catch {
              return null
            }
          },
          getCurrentSlideNo: () => currentSlideRef.current,
          goto: (no) => {
            try {
              if (domReadyRef.current) webviewRef.current?.send('studio:goto', { no })
            } catch {
              /* navigating */
            }
          }
        }),
        []
      )

      const sendSettingsToGuest = useCallback(() => {
        const latest = latestRef.current
        if (!domReadyRef.current || !webviewRef.current || sentConfigRef.current === latest.configKey) return
        try {
          webviewRef.current.send('studio:set-mode', latest.config)
          sentConfigRef.current = latest.configKey
          bump('settingsSent')
        } catch {
          /* navigating; dom-ready retries */
        }
      }, [])

      useEffect(() => {
        if (!guest) return
        bump('listenersAttached')
        const onMessage = (event: any) => {
          try {
            if (latestRef.current.url && new URL(guest.getURL()).origin !== new URL(latestRef.current.url).origin)
              return
          } catch {
            return
          }
          bump('messages', event.channel)
          const [payload] = event.args || []
          if (event.channel === 'studio:slide-changed' || event.channel === 'studio:ready') {
            if (Number.isInteger(payload?.no) && payload.no > 0 && payload.no <= 100000) {
              setCurrentSlide((previous) => ({
                no: payload.no,
                total:
                  Number.isInteger(payload.total) && payload.total >= payload.no
                    ? payload.total
                    : Math.max(previous.total, payload.no)
              }))
              if (event.channel === 'studio:slide-changed') latestRef.current.onPositionChange?.(payload.no)
            }
          } else if (event.channel === 'studio:source-click') {
            const valid = validateSourceClickPayload(payload)
            if (valid) latestRef.current.onSourceClick?.(valid)
          } else if (event.channel === 'studio:wheel-zoom' && (payload?.direction === 1 || payload?.direction === -1)) {
            changeZoom(payload.direction)
          } else if (event.channel === 'studio:wheel-nav' && (payload?.direction === 1 || payload?.direction === -1)) {
            const keyCode = payload.direction > 0 ? 'Right' : 'Left'
            guest.sendInputEvent({ type: 'keyDown', keyCode })
            guest.sendInputEvent({ type: 'keyUp', keyCode })
          } else if (event.channel === 'studio:capabilities') {
            if (typeof payload?.ok === 'boolean' && Array.isArray(payload.missing)) {
              const valid = {
                ok: payload.ok,
                missing: payload.missing.filter((name: unknown) => typeof name === 'string').slice(0, 20),
                slideCount: Math.min(100000, Math.max(0, Number(payload.slideCount) || 0))
              }
              setCapabilities(valid)
              if (!valid.ok) console.warn('[preview] DOM không tương thích', valid.missing)
            }
          } else if (event.channel === 'studio:bridge-status' && isPreviewDebug())
            console.debug('[preview] bridge', payload)
        }
        const onStartNavigation = (event: any) => {
          if (event?.isMainFrame === false || event?.isInPlace) return
          domReadyRef.current = false
          sentConfigRef.current = ''
          bump('loads')
        }
        const onReady = () => {
          domReadyRef.current = true
          setLoadError(null)
          sendSettingsToGuest()
          guest.setAudioMuted(!latestRef.current.active)
          guest.send('studio:visibility', latestRef.current.active)
        }
        const onFailLoad = (event: any) => {
          if (event?.isMainFrame === false || event?.errorCode === -3) return
          setLoadError(event?.errorDescription || `Không tải được trang preview (mã ${event?.errorCode})`)
        }
        const onRenderGone = () => {
          domReadyRef.current = false
          setLoadError('Tiến trình hiển thị preview vừa dừng đột ngột.')
        }
        const onDestroyed = () => {
          domReadyRef.current = false
          assignedUrlRef.current = ''
        }
        guest.addEventListener('ipc-message', onMessage)
        guest.addEventListener('did-start-navigation', onStartNavigation)
        guest.addEventListener('dom-ready', onReady)
        guest.addEventListener('did-fail-load', onFailLoad)
        guest.addEventListener('render-process-gone', onRenderGone)
        guest.addEventListener('destroyed', onDestroyed)
        return () => {
          guest.removeEventListener('ipc-message', onMessage)
          guest.removeEventListener('did-start-navigation', onStartNavigation)
          guest.removeEventListener('dom-ready', onReady)
          guest.removeEventListener('did-fail-load', onFailLoad)
          guest.removeEventListener('render-process-gone', onRenderGone)
          guest.removeEventListener('destroyed', onDestroyed)
          domReadyRef.current = false
          assignedUrlRef.current = ''
          sentConfigRef.current = ''
        }
      }, [changeZoom, guest, sendSettingsToGuest])

      useEffect(() => {
        const decision = decidePreviewNavigation({
          guestReady: !!guest,
          status,
          url,
          loadedUrl: loadedUrlRef.current,
          assignedUrl: assignedUrlRef.current,
          previousMode: previousModeRef.current,
          navMode: settings.preview.navMode,
          currentSlide: currentSlideRef.current,
          restoreSlideNo,
          restoreSuffix
        })
        if (decision.action !== 'assign' || !guest) {
          if (guest && status === 'running' && assignedUrlRef.current) previousModeRef.current = settings.preview.navMode
          return
        }
        const version = ++navigationVersion.current
        let cancelled = false
        const assign = async () => {
          try {
            if (assignedUrlRef.current === decision.nextUrl) return
            await window.api.preview.registerGuest({ webContentsId: guest.getWebContentsId(), url: decision.nextUrl })
            if (cancelled || version !== navigationVersion.current) return
            loadedUrlRef.current = decision.nextLoadedUrl
            assignedUrlRef.current = decision.nextUrl
            previousModeRef.current = settings.preview.navMode
            domReadyRef.current = false
            sentConfigRef.current = ''
            setCapabilities(null)
            guest.src = decision.nextUrl
            if (restoreSlideNo || restoreSuffix) latestRef.current.onRestoreComplete?.()
          } catch (error) {
            console.debug('[preview] attachment pending', error)
          }
        }
        const onAttached = () => {
          void assign()
        }
        guest.addEventListener('dom-ready', onAttached)
        void assign()
        return () => {
          cancelled = true
          guest.removeEventListener('dom-ready', onAttached)
        }
      }, [guest, url, status, projectId, settings.preview.navMode, restoreSlideNo, restoreSuffix])
      useEffect(() => {
        sendSettingsToGuest()
      }, [configKey, guest, sendSettingsToGuest])
      useEffect(() => {
        try {
          if (domReadyRef.current && guest) {
            guest.setAudioMuted(!active)
            guest.send('studio:visibility', active)
          }
        } catch {
          /* Guest is navigating. */
        }
      }, [active, guest])
      useEffect(() => {
        if (status === 'starting' && !settings.preview.restoreSlideAfterRestart)
          setCurrentSlide((value) => ({ ...value, no: 1 }))
      }, [status, settings.preview.restoreSlideAfterRestart])

      const setMode = (mode: typeof settings.preview.navMode) => {
        void update({ preview: { navMode: mode } })
      }
      const fitWidthAuto = () => {
        setZoomFactor(1)
        if (settings.preview.fitMode !== 'fit-width') void update({ preview: { fitMode: 'fit-width' } })
      }
      const handleReload = () => webviewRef.current?.reload?.()
      const navigateByKey = (keyCode: 'Left' | 'Right', fallback: number) => {
        const guest = webviewRef.current
        if (settings.preview.navMode !== 'paged') {
          guest?.send?.('studio:goto', { no: fallback })
          return
        }
        if (guest?.sendInputEvent) {
          guest.sendInputEvent({ type: 'keyDown', keyCode })
          guest.sendInputEvent({ type: 'keyUp', keyCode })
        } else guest?.send?.('studio:goto', { no: fallback })
      }
      const handlePrevSlide = () => navigateByKey('Left', Math.max(1, currentSlide.no - 1))
      const handleNextSlide = () =>
        navigateByKey(
          'Right',
          settings.preview.navMode === 'paged'
            ? currentSlide.no + 1
            : Math.min(Math.max(1, currentSlide.total), currentSlide.no + 1)
        )
      const handleOpenExternal = () => url && window.open(url, '_blank')
      const handleOpenPresenter = () => url && window.open(presenterUrl(url, currentSlide.no), '_blank')

      return (
        <div className="flex h-full flex-col overflow-hidden bg-slate-950">
          <div className="app-chrome flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-3 py-2 text-xs">
            <div className="flex min-w-0 items-center gap-1.5">
              <button
                onClick={handlePrevSlide}
                disabled={status !== 'running'}
                title="Slide trước (←)"
                className="rounded p-1 text-slate-300 transition-colors hover:bg-slate-800 hover:text-slate-50 disabled:opacity-30"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                onClick={handleNextSlide}
                disabled={status !== 'running'}
                title="Slide sau (→)"
                className="rounded p-1 text-slate-300 transition-colors hover:bg-slate-800 hover:text-slate-50 disabled:opacity-30"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
              <button
                onClick={handleReload}
                disabled={status !== 'running'}
                title="Tải lại trang"
                className="rounded p-1 text-slate-300 transition-colors hover:bg-slate-800 hover:text-slate-50 disabled:opacity-30"
              >
                <RotateCw className="h-3.5 w-3.5" />
              </button>
              <span className="mx-1 h-4 w-px bg-slate-700" />
              <span className="whitespace-nowrap font-mono text-[11px] text-slate-300">
                Slide {currentSlide.no} / {currentSlide.total}
              </span>
              <PreviewModeControls mode={settings.preview.navMode} onChange={setMode} />
              {url ? (
                <a
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  className="max-w-[180px] truncate font-mono text-[11px] text-blue-400 hover:underline"
                  title={new URL(url).origin}
                >
                  {new URL(url).origin}
                </a>
              ) : (
                <span className="font-mono text-[11px] text-slate-500">Chưa kết nối</span>
              )}
              {lanUrl && (
                <a
                  href={lanUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="max-w-[170px] truncate font-mono text-[11px] text-emerald-400 hover:underline"
                  title="Mở preview từ thiết bị cùng mạng"
                >
                  LAN {lanUrl}
                </a>
              )}
            </div>
            <div className="flex items-center gap-1">
              <div className="flex items-center rounded-md border border-slate-700 bg-slate-800/70 p-0.5">
                <button
                  onClick={() => changeZoom(-1)}
                  disabled={status !== 'running' || zoomFactor <= 0.5}
                  title="Thu nhỏ slide"
                  aria-label="Thu nhỏ slide"
                  className="rounded p-1 text-slate-300 transition-colors hover:bg-slate-700 hover:text-slate-50 disabled:opacity-30"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <span
                  className="min-w-[2.75rem] px-1 text-center font-mono text-[10px] text-slate-300"
                  aria-live="polite"
                >
                  {Math.round(zoomFactor * 100)}%
                </span>
                <button
                  onClick={() => changeZoom(1)}
                  disabled={status !== 'running' || zoomFactor >= 2.5}
                  title="Phóng to slide"
                  aria-label="Phóng to slide"
                  className="rounded p-1 text-slate-300 transition-colors hover:bg-slate-700 hover:text-slate-50 disabled:opacity-30"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
                <span className="mx-0.5 h-4 w-px bg-slate-700" />
                <button
                  onClick={fitWidthAuto}
                  disabled={status !== 'running'}
                  title="Tự khớp slide theo chiều rộng preview"
                  aria-pressed={settings.preview.fitMode === 'fit-width' && zoomFactor === 1}
                  className={`whitespace-nowrap rounded px-1.5 py-1 text-[10px] font-medium transition-colors disabled:opacity-30 ${settings.preview.fitMode === 'fit-width' && zoomFactor === 1 ? 'bg-blue-600 text-white' : 'text-slate-300 hover:bg-slate-700 hover:text-slate-50'}`}
                >
                  Fit Width Auto
                </button>
              </div>
              <button
                onClick={handleOpenPresenter}
                disabled={status !== 'running'}
                title="Mở chế độ Presenter"
                className="flex items-center gap-1 rounded px-2 py-1 text-[11px] text-slate-300 transition-colors hover:bg-slate-800 hover:text-slate-50 disabled:opacity-30"
              >
                <Presentation className="h-3.5 w-3.5 text-purple-400" />
                <span className="hidden md:inline">Presenter</span>
              </button>
              <button
                onClick={handleOpenExternal}
                disabled={status !== 'running'}
                title="Mở trình duyệt ngoài"
                className="flex items-center gap-1 rounded px-2 py-1 text-[11px] text-slate-300 transition-colors hover:bg-slate-800 hover:text-slate-50 disabled:opacity-30"
              >
                <ExternalLink className="h-3.5 w-3.5 text-blue-400" />
                <span className="hidden md:inline">Browser</span>
              </button>
            </div>
          </div>
          {isPreviewDebug() && (
            <div className="px-3 text-[10px] text-slate-400">
              loads={previewStats.loads} cfg={previewStats.settingsSent} msg=
              {Object.values(previewStats.messages).reduce((a, b) => a + b, 0)}
            </div>
          )}
          {capabilities?.ok === false && settings.preview.navMode !== 'paged' && (
            <div role="alert" className="bg-amber-950 p-2 text-xs text-amber-200">
              Chế độ cuộn chưa tương thích với phiên bản Slidev này.{' '}
              <button className="underline" onClick={() => setMode('paged')}>
                Chuyển về chế độ theo trang
              </button>
            </div>
          )}
          <div className="relative flex-1 overflow-hidden bg-slate-950">
            {status === 'running' && compileError && (
              <div className="absolute left-2 right-2 top-2 z-20 flex items-center gap-2 rounded-lg border border-rose-700/60 bg-rose-950/90 px-3 py-2 text-xs text-rose-100 shadow-lg">
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-300" />
                <span className="font-medium">
                  Lỗi biên dịch{compileError.slideNo ? ` · slide ${compileError.slideNo}` : ''}:
                </span>
                <span className="flex-1 truncate font-mono text-rose-100/80" title={compileError.raw}>
                  {compileError.summary}
                </span>
                <button
                  onClick={onGotoError}
                  disabled={!compileError.file && !compileError.slideNo}
                  className="shrink-0 underline decoration-rose-300/50 hover:text-slate-50 disabled:opacity-40"
                >
                  Đi tới lỗi
                </button>
                <button
                  onClick={onOpenConsole}
                  className="shrink-0 underline decoration-rose-300/50 hover:text-slate-50"
                >
                  Console
                </button>
                <button
                  onClick={onDismissCompileError}
                  aria-label="Ẩn lỗi biên dịch"
                  className="shrink-0 rounded px-1 text-rose-200 hover:bg-rose-900"
                >
                  Ẩn
                </button>
              </div>
            )}
            {status === 'queued' && (
              <div className="flex h-full items-center justify-center text-sm text-slate-400">
                Đang chờ lượt khởi chạy server…
              </div>
            )}
            {status === 'installing' && (
              <div className="flex h-full flex-col items-center justify-center space-y-3 p-6 text-center">
                <Loader2 className="h-8 w-8 animate-spin text-blue-400" />
                <p className="text-sm font-medium text-slate-200">Đang cài đặt thư viện dự án...</p>
                <button onClick={onOpenConsole} className="text-xs text-blue-400 underline hover:text-blue-300">
                  Xem tiến trình
                </button>
              </div>
            )}
            {status === 'starting' && (
              <div className="flex h-full flex-col items-center justify-center space-y-3 p-6 text-center">
                <Loader2 className="h-8 w-8 animate-spin text-amber-400" />
                <p className="text-sm font-medium text-slate-200">
                  {isRecompiling ? 'Đang biên dịch lại Slidev với --force...' : 'Đang khởi chạy Slidev dev server...'}
                </p>
                <button onClick={onOpenConsole} className="text-xs text-blue-400 underline hover:text-blue-300">
                  Xem log tiến trình
                </button>
              </div>
            )}
            {status === 'error' && (
              <div className="flex h-full flex-col items-center justify-center space-y-3 p-6 text-center">
                <AlertCircle className="h-10 w-10 text-rose-400" />
                <p className="text-sm font-medium text-slate-200">Không thể khởi động Slidev</p>
                <p className="max-w-lg break-all rounded-lg border border-rose-900/50 bg-rose-950/40 p-3 font-mono text-xs text-rose-300/80">
                  {error || 'Lỗi không xác định khi chạy lệnh slidev'}
                </p>
                <div className="flex gap-3 pt-2">
                  <button
                    onClick={onRetry}
                    className="rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-500"
                  >
                    Thử lại
                  </button>
                  <button
                    onClick={onOpenConsole}
                    className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-700"
                  >
                    Mở Console Log
                  </button>
                </div>
              </div>
            )}
            {status === 'stopped' && (
              <div className="flex h-full flex-col items-center justify-center space-y-3 p-6 text-center">
                <p className="text-sm text-slate-400">Máy chủ Slidev hiện đang dừng</p>
                <button
                  onClick={onRetry}
                  className="rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-500"
                >
                  Khởi động lại máy chủ
                </button>
              </div>
            )}
            {status === 'running' && loadError && (
              <div
                role="alert"
                className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-slate-950/95 p-6 text-center"
              >
                <AlertCircle className="h-8 w-8 text-amber-400" />
                <p className="text-sm font-medium text-slate-200">{loadError}</p>
                <div className="flex gap-2">
                  <button
                    onClick={() => {
                      setLoadError(null)
                      handleReload()
                    }}
                    className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500"
                  >
                    Tải lại preview
                  </button>
                  <button
                    onClick={onRetry}
                    className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-700"
                  >
                    Khởi động lại server
                  </button>
                </div>
              </div>
            )}
            {status === 'running' && url && preloadPath && (
              <webview
                src="about:blank"
                ref={setGuest}
                preload={preloadPath}
                partition={`persist:slidev-preview-${projectId}`}
                webpreferences="contextIsolation=yes"
                className="h-full w-full border-0"
                style={{ width: '100%', height: '100%', border: 'none' }}
              />
            )}
          </div>
        </div>
      )
    }
  )
)

PreviewPane.displayName = 'PreviewPane'
