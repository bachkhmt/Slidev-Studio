import { expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { resolvePreloadPath } from '../electron/utils/preloadPath'

it('resolves the same CommonJS guest preload from the main entry and a split IPC chunk', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-preload-'))
  try {
    const preload = path.join(root, 'preload')
    fs.mkdirSync(preload)
    for (const extension of ['cjs', 'mjs', 'js']) fs.writeFileSync(path.join(preload, `webview.${extension}`), '')
    const expected = path.join(preload, 'webview.cjs')
    expect(resolvePreloadPath('webview', path.join(root, 'main'))).toBe(expected)
    expect(resolvePreloadPath('webview', path.join(root, 'main/chunks'))).toBe(expected)
    expect(() => resolvePreloadPath('index', path.join(root, 'main'))).toThrow('Không tìm thấy preload')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
