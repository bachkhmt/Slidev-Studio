import api from '../ipc-client'
import type { FileStamp } from '../../shared/documents'
import { DocumentStore } from './documentStore'

// Build the IO explicitly: `api.fs.watch` is the file-tree directory watcher and must
// not be mistaken for the store's document watcher. Optional capabilities are only
// declared when the host provides them.
const fs = api.fs
const draftApi = api.documents
const pending = new Map<string, { dirty: boolean; timer?: ReturnType<typeof setTimeout> }>()
function publishDraftState(path: string, dirty: boolean, revision: number) {
  const previous = pending.get(path)
  clearTimeout(previous?.timer)
  const emit = () => draftApi?.state(path, dirty, revision)
  if (previous?.dirty !== dirty) {
    pending.set(path, { dirty })
    emit()
  } else {
    pending.set(path, { dirty, timer: setTimeout(emit, 100) })
  }
}

export const documents = new DocumentStore({
  readFile: (path) => fs.readFile(path),
  writeFile: (...args: [string, string, FileStamp?]) => fs.writeFile(...args),
  ...(fs.statFile ? { statFile: (path: string) => fs.statFile(path) } : {}),
  ...(fs.watchDocuments ? { watch: (paths: string[]) => void fs.watchDocuments(paths).catch(() => {}) } : {}),
  ...(draftApi ? { draftState: publishDraftState } : {})
})

fs?.onDocumentsChanged?.(({ paths }) => void documents.handleExternalChange(paths).catch(() => {}))
draftApi?.onGetDraft(({ id, paths }) => draftApi.draftResult(id, documents.getDraft(paths)))
draftApi?.onExternalWrite((paths) => void documents.reloadAfterExternalWrite(paths).catch(() => {}))
