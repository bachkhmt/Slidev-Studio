import { useCallback, useMemo, useRef, useEffect, type RefObject } from 'react'
import api from '../ipc-client'
import { resolveSlideFile } from '../lib/slideIndex'
import { SlideMapCache, findSlidesForLocation, isInsideRoot } from '../lib/slideMap'
import { locateSource } from '../lib/sourceLocator'
import type { SourceClickPayload } from '../../shared/preview-bridge'
import type { AppSettings } from '../../shared/settings'
import type { ProcessSnapshot } from '../state/processStore'
import type { PreviewPaneHandle } from '../components/PreviewPane'
import type { EditorPaneHandle } from '../components/EditorPane'
import type { ImperativePanelHandle } from 'react-resizable-panels'
export function useEditorPreviewSync({
  projectPath,
  activeEntryFile,
  settings,
  compileError,
  previewRef,
  editorRef,
  editorPanelRef,
  setSourceToast,
  slideMapRef
}: {
  projectPath: string
  activeEntryFile: string
  settings: AppSettings
  compileError: ProcessSnapshot['compileError']
  previewRef: RefObject<PreviewPaneHandle>
  editorRef: RefObject<EditorPaneHandle>
  editorPanelRef: RefObject<ImperativePanelHandle>
  setSourceToast: (message: string) => void
  slideMapRef: { current: SlideMapCache }
}) {
  const cursorSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const activeProjectRef = useRef(projectPath)
  activeProjectRef.current = projectPath
  const sourceJumpSuppressionRef = useRef<{ file: string; line: number; expiresAt: number } | null>(null)
  const resolveProjectFile = useCallback(
    (file: string) => {
      const normalized = file.replace(/\\/g, '/')
      if (normalized.startsWith('/') || /^[a-z]:\//i.test(normalized)) return normalized
      return `${projectPath?.replace(/\\/g, '/').replace(/\/$/, '')}/${normalized.replace(/^\.\//, '')}`
    },
    [projectPath]
  )

  const compileErrorMarker = useMemo(() => {
    if (!compileError?.file || !compileError.line) return undefined
    return {
      file: resolveProjectFile(compileError.file),
      line: compileError.line,
      column: compileError.column,
      message: compileError.summary
    }
  }, [compileError, resolveProjectFile])

  const gotoCompileError = useCallback(async () => {
    if (!compileError || !projectPath || !activeEntryFile) return
    const entryPath = `${projectPath.replace(/\\/g, '/').replace(/\/$/, '')}/${activeEntryFile}`
    let file = compileError.file ? resolveProjectFile(compileError.file) : entryPath
    let line = compileError.line
    if (!line && compileError.slideNo) {
      try {
        const slide = (await slideMapRef.current.get(entryPath)).find((item) => item.no === compileError.slideNo)
        line = slide?.contentStartLine || 1
        file = slide?.file || entryPath
      } catch {
        line = 1
        file = entryPath
      }
    }
    editorPanelRef.current?.expand()
    editorRef.current?.reveal({
      file,
      line: line || 1,
      column: compileError.column || 1,
      length: 0,
      confidence: 'exact'
    })
  }, [activeEntryFile, compileError, projectPath, resolveProjectFile, editorPanelRef, editorRef, slideMapRef])

  const handleEditorCursorChange = useCallback(
    (file: string, line: number) => {
      if (!settings.preview.sourceJump.syncEditorToPreview || !activeEntryFile || !projectPath) return
      const normalizedFile = file.replace(/\\/g, '/').toLocaleLowerCase()
      const suppressed = sourceJumpSuppressionRef.current
      if (suppressed && Date.now() < suppressed.expiresAt && suppressed.file === normalizedFile) {
        if (cursorSyncTimerRef.current) {
          clearTimeout(cursorSyncTimerRef.current)
          cursorSyncTimerRef.current = null
        }
        if (suppressed.line === line) sourceJumpSuppressionRef.current = null
        return
      }
      if (cursorSyncTimerRef.current) clearTimeout(cursorSyncTimerRef.current)
      cursorSyncTimerRef.current = setTimeout(async () => {
        const entryFile = `${projectPath.replace(/\\/g, '/').replace(/\/$/, '')}/${activeEntryFile}`
        try {
          const candidates = findSlidesForLocation(await slideMapRef.current.get(entryFile), file, line)
          const current = previewRef.current?.getCurrentSlideNo() || 1
          const target = candidates.sort((a, b) => Math.abs(a.no - current) - Math.abs(b.no - current))[0]
          if (target && target.no !== current && activeProjectRef.current === projectPath)
            previewRef.current?.goto(target.no)
        } catch (error) {
          console.warn('Không thể đồng bộ con trỏ Editor với Preview:', error)
        }
      }, 250)
    },
    [activeEntryFile, projectPath, settings.preview.sourceJump.syncEditorToPreview, previewRef, slideMapRef]
  )

  const handleSourceClick = useCallback(
    async (payload: SourceClickPayload) => {
      if (!activeEntryFile || !projectPath) return
      try {
        const entryFile = `${projectPath.replace(/\\/g, '/').replace(/\/$/, '')}/${activeEntryFile}`
        const indexedSlide = (await slideMapRef.current.get(entryFile)).find((slide) => slide.no === payload.slideNo)
        const candidate = payload.slideMeta?.filepath
          ? resolveSlideFile(entryFile, projectPath, payload.slideMeta.filepath)
          : undefined
        const metadataFile = candidate && isInsideRoot(projectPath, candidate) ? candidate : undefined
        const file = metadataFile || indexedSlide?.file || entryFile
        const markdown = await api.fs.readFile(file)
        const totalLines = markdown.split(/\r?\n/).length
        let slide = indexedSlide || {
          no: payload.slideNo,
          startLine: 1,
          contentStartLine: 1,
          endLine: totalLines,
          file
        }
        const sameAsIndexed =
          metadataFile && metadataFile.replace(/\\/g, '/').toLowerCase() === slide.file.replace(/\\/g, '/').toLowerCase()
        if (metadataFile && !sameAsIndexed)
          slide = { ...slide, file, startLine: 1, contentStartLine: 1, endLine: totalLines }
        if (
          metadataFile &&
          (!indexedSlide || !sameAsIndexed) &&
          payload.slideMeta?.start &&
          payload.slideMeta.start <= totalLines
        )
          slide = { ...slide, startLine: payload.slideMeta.start, contentStartLine: payload.slideMeta.start }
        const location = locateSource(payload, slide, markdown, file)
        if (activeProjectRef.current !== projectPath) return
        sourceJumpSuppressionRef.current = {
          file: location.file.replace(/\\/g, '/').toLocaleLowerCase(),
          line: location.line,
          expiresAt: Date.now() + 2500
        }
        editorPanelRef.current?.expand()
        editorRef.current?.reveal(location)
        if (location.confidence === 'slide')
          setSourceToast(`Không xác định được vị trí chính xác — đã đưa bạn tới đầu slide ${payload.slideNo}.`)
        else if (location.confidence === 'fuzzy')
          setSourceToast(`Đã mở vị trí gần đúng trong slide ${payload.slideNo}.`)
        else setSourceToast(`Đã mở dòng ${location.line} trong ${location.file.split('/').pop()}.`)
        setTimeout(() => setSourceToast(''), 3600)
      } catch (error: any) {
        setSourceToast(`Không thể tìm source: ${error.message || 'lỗi đọc Markdown'}`)
        setTimeout(() => setSourceToast(''), 3600)
      }
    },
    [activeEntryFile, projectPath, editorPanelRef, editorRef, setSourceToast, slideMapRef]
  )

  useEffect(
    () => () => {
      if (cursorSyncTimerRef.current) clearTimeout(cursorSyncTimerRef.current)
    },
    []
  )
  return { compileErrorMarker, gotoCompileError, handleEditorCursorChange, handleSourceClick }
}
