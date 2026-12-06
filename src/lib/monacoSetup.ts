import { loader } from '@monaco-editor/react'
import * as monaco from 'monaco-editor/editor/editor.api.js'
import 'monaco-editor/languages/definitions/markdown/register.js'
import 'monaco-editor/languages/definitions/yaml/register.js'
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
