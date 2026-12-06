import fs from 'node:fs'
import path from 'node:path'

// Rollup can put a shared utility in main/chunks rather than alongside index.js.
// Main and IPC must resolve the same preload, with CommonJS preferred for guests.
export function resolvePreloadPath(name: 'index' | 'webview', moduleDir = import.meta.dirname): string {
  for (const dir of [path.resolve(moduleDir, '../preload'), path.resolve(moduleDir, '../../preload')]) {
    for (const extension of ['cjs', 'mjs', 'js']) {
      const candidate = path.join(dir, `${name}.${extension}`)
      if (fs.existsSync(candidate)) return candidate
    }
  }
  throw new Error(`Không tìm thấy preload ${name} trong bản build`)
}
