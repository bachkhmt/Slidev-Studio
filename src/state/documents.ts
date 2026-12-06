import api from '../ipc-client'
import type { FileStamp } from '../../shared/documents'
import { DocumentStore } from './documentStore'

// Build the IO explicitly: `api.fs.watch` is the file-tree directory watcher and must
// not be mistaken for the store's document watcher. Optional capabilities are only
// declared when the host provides them.
const fs = api.fs
export const documents = new DocumentStore({
  readFile: (path) => fs.readFile(path),
  writeFile: (...args: [string, string, FileStamp?]) => fs.writeFile(...args),
  ...(fs.statFile ? { statFile: (path: string) => fs.statFile(path) } : {}),
  ...(fs.watchDocuments ? { watch: (paths: string[]) => void fs.watchDocuments(paths).catch(() => {}) } : {})
})

fs?.onDocumentsChanged?.(({ paths }) => void documents.handleExternalChange(paths).catch(() => {}))
