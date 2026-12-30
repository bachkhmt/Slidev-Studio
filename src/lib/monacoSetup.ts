import { loader } from '@monaco-editor/react'
import * as monaco from 'monaco-editor/editor/editor.api.js'
// The core API has no search: this adds find, replace and their shortcuts (Cmd/Ctrl+F).
import 'monaco-editor/features/find/register.js'
import 'monaco-editor/features/snippet/register.js'
import 'monaco-editor/editor/contrib/suggest/browser/suggestController.js'
// Icon font of the search box; otherwise it only arrives with the first TypeScript or JSON file.
import 'monaco-editor/features/codicon/register.js'
import 'monaco-editor/languages/definitions/markdown/register.js'
import 'monaco-editor/languages/definitions/yaml/register.js'
import 'monaco-editor/languages/definitions/typescript/register.js'
import 'monaco-editor/languages/definitions/javascript/register.js'
import 'monaco-editor/languages/definitions/css/register.js'
import 'monaco-editor/languages/definitions/html/register.js'
import 'monaco-editor/language/json/monaco.contribution'
import 'monaco-editor/language/css/monaco.contribution'
import 'monaco-editor/language/html/monaco.contribution'
import 'monaco-editor/language/typescript/monaco.contribution'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'
import JsonWorker from 'monaco-editor/language/json/json.worker?worker'
import CssWorker from 'monaco-editor/language/css/css.worker?worker'
import HtmlWorker from 'monaco-editor/language/html/html.worker?worker'
import TsWorker from 'monaco-editor/language/typescript/ts.worker?worker'
self.MonacoEnvironment = {
  getWorker: (_id, label) =>
    label === 'json'
      ? new JsonWorker()
      : label === 'css'
        ? new CssWorker()
        : label === 'html'
          ? new HtmlWorker()
          : ['typescript', 'javascript'].includes(label)
            ? new TsWorker()
            : new EditorWorker()
}
loader.config({ monaco })

monaco.languages.register({ id: 'latex', extensions: ['.tex', '.bib', '.sty', '.cls'] })
monaco.languages.setLanguageConfiguration('latex', {
  comments: { lineComment: '%' },
  brackets: [
    ['{', '}'],
    ['[', ']'],
    ['(', ')']
  ],
  autoClosingPairs: [
    { open: '{', close: '}' },
    { open: '[', close: ']' }
  ]
})
monaco.languages.setMonarchTokensProvider('latex', {
  tokenizer: {
    root: [
      [/%.*$/, 'comment'],
      [/\\[a-zA-Z@]+\*?/, 'keyword'],
      [/\\[^a-zA-Z]/, 'keyword'],
      [/[{}[\]]/, 'delimiter.bracket'],
      [/\$\$?|\\\(|\\\)/, 'string'],
      [/\d+/, 'number']
    ]
  }
})
