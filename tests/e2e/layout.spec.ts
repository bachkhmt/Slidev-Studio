import { test, expect } from '@playwright/test'
// @ts-expect-error test harness is an ordinary ESM script
import { launchFixture } from '../../scripts/desktop-fixture.mjs'

async function openProject(f: any, name: string) {
  const home = f.page.getByTitle('Về màn hình chính (Home Dashboard)')
  if (await home.isVisible()) await home.click()
  await f.page.getByRole('heading', { name, exact: true }).click()
  await expect(f.page.locator('.monaco-editor .view-lines').first()).toBeVisible()
}
function horizontalSizes(f: any): Promise<number[]> {
  return f.page.evaluate(() =>
    Array.from(document.querySelectorAll('[data-panel-group-direction="horizontal"] > [data-panel-size]')).map((el) =>
      Math.round(Number(el.getAttribute('data-panel-size')))
    )
  )
}
async function dragEditorPreviewHandle(f: any, dx: number) {
  const handle = f.page.getByTitle('Kéo để đổi kích thước · nhấp đúp để đặt lại').nth(1)
  const box = (await handle.boundingBox())!
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2
  await f.page.mouse.move(x, y)
  await f.page.mouse.down()
  await f.page.mouse.move(x + dx, y, { steps: 10 })
  await f.page.mouse.up()
}

test('each project keeps its own panel layout across tab switches', async () => {
  const f = await launchFixture({ offline: true })
  try {
    await openProject(f, 'slides-30')
    const defaults = await horizontalSizes(f)
    await dragEditorPreviewHandle(f, -200)
    const layoutA = await horizontalSizes(f)
    expect(layoutA).not.toEqual(defaults)

    await openProject(f, 'slides-100')
    // A project without a saved layout starts from the defaults, not from project A's layout.
    await expect.poll(() => horizontalSizes(f)).toEqual(defaults)
    await dragEditorPreviewHandle(f, 200)
    const layoutB = await horizontalSizes(f)
    expect(layoutB).not.toEqual(layoutA)

    await f.page.getByRole('tab', { name: 'slides-30', exact: true }).click()
    await expect.poll(() => horizontalSizes(f)).toEqual(layoutA)
    await f.page.getByRole('tab', { name: 'slides-100', exact: true }).click()
    await expect.poll(() => horizontalSizes(f)).toEqual(layoutB)
  } finally {
    await f.close()
  }
})
