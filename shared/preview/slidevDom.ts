// Checked against @slidev/cli 53.0.0 overview/print structure. Check fixtures before upgrading Slidev.
export const SLIDEV_SELECTORS = {
  root: '#app > div',
  bareSlide: '.slidev-page, .slidev-slide, .slide',
  item: '.overview-slide-block, .print-slide-container',
  rootNav: ':scope > nav',
  rootSummary: ':scope > div.absolute',
  rootMain: ':scope > main',
  scrollStyle: 'style[data-studio-scroll-style]',
  jumpStyle: 'style[data-studio-jump-style]',
  slide: '[data-slidev-no], [data-slide-no], .slidev-page, .slidev-slide, .slide',
  overviewBlock: '.overview-slide-block',
  printContainer: '.print-slide-container',
  overviewList: 'main',
  printList: '#print-content',
  nav: '#app > div > nav',
  summary: '#app > div > div.absolute',
  indexRail: ':scope > .select-none.text-right',
  card: ':scope > .flex.flex-col'
} as const
export function probeSlidevDom(doc: Pick<Document, 'querySelector' | 'querySelectorAll'>) {
  const missing: string[] = []
  const slideCount = doc.querySelectorAll(SLIDEV_SELECTORS.slide).length
  if (!slideCount) missing.push('slide')
  if (!doc.querySelector(SLIDEV_SELECTORS.overviewList) && !doc.querySelector(SLIDEV_SELECTORS.printList))
    missing.push('slideList')
  return { ok: !missing.length, missing, slideCount }
}
