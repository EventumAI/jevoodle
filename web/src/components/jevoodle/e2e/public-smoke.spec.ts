import { test, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { waitForRound } from './round-flow'

test('standalone mock start and one classic round', async ({ page }, info) => {
  const errors: string[] = []
  const external: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (['localhost', '127.0.0.1'].includes(url.hostname)) return route.continue()
    external.push(url.origin)
    return route.abort()
  })
  const dir = '/tmp/jevoodle-public-check'
  await mkdir(dir, { recursive: true })
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled()
  await expect(page.getByTestId('start-demo').locator('path').first()).toBeAttached()
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: `${dir}/public-start-${info.project.name}.png`, fullPage: true })
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await waitForRound(page)
  await expect(page.getByTestId('target-word')).not.toHaveText('Get ready')
  const canvas = page.getByTestId('drawing-canvas')
  await canvas.scrollIntoViewIfNeeded()
  const box = (await canvas.boundingBox())!
  await page.mouse.move(box.x + box.width * .15, box.y + box.height * .35)
  await page.mouse.down()
  for (let i = 0; i < 40; i++) {
    await page.mouse.move(box.x + box.width * (.15 + i / 40 * .65), box.y + box.height * (.35 + Math.sin(i * 1.5) * .12))
  }
  await page.mouse.up()
  await expect(page.getByTestId('win-moment')).toBeVisible({ timeout: 15000 })
  await page.screenshot({ path: `${dir}/public-won-${info.project.name}.png`, fullPage: true })
  await expect(page.getByTestId('round-countdown')).toHaveText('3', { timeout: 5000 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  expect(errors).toEqual([])
  expect(external).toEqual([])
})
