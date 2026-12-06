const R = new URL('../../..', import.meta.url).pathname.replace(/\/$/, '')
const { parseSlideIndex } = await import(R + '/src/lib/slideIndex.ts')
const { checkSlideMarkdown } = await import(R + '/src/lib/markdownGuard.ts')
const { locateSource } = await import(R + '/src/lib/sourceLocator.ts')
const { foldText, countNonOverlapping } = await import(R + '/shared/preview/textNormalize.ts')
const { stripAnsi } = await import(R + '/electron/utils/stripAnsi.ts')

// Realistic deck: 300 slides, Vietnamese text, frontmatter, code, script/style, comments
const slides: string[] = ['---\ntheme: seriph\ntitle: Bài giảng Học sâu\nclass: text-center\ndrawings:\n  persist: false\n---\n\n# Bài giảng Học sâu\n']
for (let i = 1; i < 300; i++) {
  const fm = i % 4 === 0 ? `---\nlayout: two-cols\nclass: px-4\n---\n` : '---\n'
  slides.push(fm + `\n# Chương ${i}: Mạng nơ-ron tích chập và tối ưu hoá\n\n- Gradient descent cập nhật trọng số theo hướng âm của đạo hàm ${i}\n- Hàm mất mát cross-entropy đo khoảng cách phân phối\n- Batch normalization ổn định quá trình huấn luyện\n\n` +
    (i % 3 === 0 ? '```python\nimport torch\nmodel = torch.nn.Linear(128, 10)\nfor x, y in loader:\n    loss = criterion(model(x), y)\n    loss.backward()\n```\n\n' : '') +
    (i % 5 === 0 ? '<script setup>\nconst n = ref(0)\n</script>\n\n<style>\nh1 { color: red }\n</style>\n\n' : '') +
    (i % 7 === 0 ? '<!--\nGhi chú của người trình bày: nhấn mạnh vào ví dụ minh hoạ\n-->\n' : '') +
    `| Lớp | Tham số |\n|---|---|\n| Conv | ${i * 64} |\n| FC | ${i * 10} |\n`)
}
const md = slides.join('\n')
const entry = '/Users/me/decks/dl/slides.md'
const logs = Array.from({ length: 4000 }, (_, i) => `\u001b[32m✓\u001b[39m \u001b[2m${i}\u001b[22m [vite] hmr update /slides.md?password=abc \u001b[36m/@slidev/slides/${i % 300}.md\u001b[39m`)
const payloads = Array.from({ length: 40 }, (_, i) => ({ slideNo: (i * 7) % 299 + 1, clickedText: 'Hàm mất mát cross-entropy', context: 'Hàm mất mát cross-entropy đo khoảng cách phân phối Batch normalization', occurrenceIndex: 0, kind: (i % 3 === 0 ? 'code' : 'text'), codeText: 'loss.backward()', codeLineText: 'loss.backward()', codeLine: 5, codeBlockIndex: 0 }))

const ITER = Number(process.env.ITER || 200)
let sink = 0
const t = { parseSlideIndex: 0, checkSlideMarkdown: 0, locateSource: 0 }
const t0 = performance.now()
for (let it = 0; it < ITER; it++) {
  // per keystroke/debounce: reindex deck + guard on save
  let a = performance.now()
  const idx = parseSlideIndex(md, entry); sink += idx.length
  t.parseSlideIndex += performance.now() - a
  if (it % 5 === 0) { a = performance.now(); sink += checkSlideMarkdown(md).ok ? 1 : 0; t.checkSlideMarkdown += performance.now() - a }
  // preview click -> source
  const p = payloads[it % payloads.length]
  a = performance.now()
  sink += locateSource(p as any, idx[p.slideNo - 1], md, entry).line ?? 0
  t.locateSource += performance.now() - a
  // dev-server log stream
  for (let k = 0; k < 200; k++) sink += stripAnsi(logs[(it * 200 + k) % logs.length]).length
  // DOM text matching
  sink += countNonOverlapping(foldText(md.slice(0, 20000)), 'gradient')
}
console.log(JSON.stringify({ iter: ITER, ms: +(performance.now() - t0).toFixed(1), mdBytes: md.length, sink, perCallMs: { parseSlideIndex: +(t.parseSlideIndex / ITER).toFixed(3), checkSlideMarkdown: +(t.checkSlideMarkdown / Math.ceil(ITER / 5)).toFixed(3), locateSource: +(t.locateSource / ITER).toFixed(3) } }))
