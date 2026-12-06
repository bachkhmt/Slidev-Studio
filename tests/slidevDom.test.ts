// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { probeSlidevDom } from '../shared/preview/slidevDom'
// To update the real fixture: open /overview, Copy outerHTML of #app in
// DevTools, save tests/fixtures/slidev-overview-<version>.html.
it('detects missing slides or their scroll container', () => {
  document.body.innerHTML =
    '<div id="app"><div><nav></nav><main><div class="overview-slide-block"><div class="slidev-page" data-slidev-no="1"></div></div></main></div></div>'
  expect(probeSlidevDom(document)).toMatchObject({ ok: true })
  document.querySelector('main')!.replaceWith(document.createElement('section'))
  expect(probeSlidevDom(document).missing).toContain('slideList')
})

it('recognizes the captured Slidev 53 overview and detects a renamed slide class', () => {
  document.body.innerHTML = readFileSync('tests/fixtures/slidev-overview-53.0.0.html', 'utf8')
  expect(probeSlidevDom(document)).toMatchObject({ ok: true, slideCount: 3 })
  document.querySelectorAll('.slidev-page').forEach((slide) => {
    slide.classList.replace('slidev-page', 'new-slide-class')
    slide.removeAttribute('data-slidev-no')
    slide.removeAttribute('data-slide-no')
  })
  expect(probeSlidevDom(document).missing).toContain('slide')
})
