// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'

// Browser features that Monaco needs and jsdom lacks.
vi.stubGlobal('CSS', { escape: (value: string) => value })
vi.stubGlobal('Worker', class { postMessage() {} terminate() {} addEventListener() {} removeEventListener() {} })
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
HTMLCanvasElement.prototype.getContext = () => null
vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))

it('gives every editor find and replace', async () => {
  await import('../src/lib/monacoSetup')
  const monaco = await import('monaco-editor/editor/editor.api.js')
  const editor = monaco.editor.create(document.createElement('div'), { value: 'text', language: 'latex' })
  try {
    for (const id of ['actions.find', 'editor.action.startFindReplaceAction', 'editor.action.nextMatchFindAction'])
      expect(editor.getAction(id), id).toBeTruthy()
  } finally {
    editor.dispose()
  }
}, 60000)
