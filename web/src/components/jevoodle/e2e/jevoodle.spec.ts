import { standaloneHost } from './host-page'
import { waitForRound } from './round-flow'
import {
  buzzTime,
  jevGetsIt,
  normalizeSketch,
  type MeasuredSketch,
} from '../beat-data'
import { test, expect, type Page, type Locator } from './browser'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import sharp from 'sharp'
const SCREENSHOTS =
  process.env.JEVOODLE_SCREEN_DIR ||
  '/tmp/jevoodle-public-check'
test.setTimeout(120000)
async function open(page: Page, query = '') {
  await standaloneHost(page)
  page.on('pageerror', (error) =>
    console.log(`Browser error: ${error.stack || error.message}`),
  )
  page.on('requestfailed', (request) =>
    console.log(
      `Failed browser request: ${new URL(request.url()).pathname}: ${request.failure()?.errorText}`,
    ),
  )
  await page.context().addCookies([
    {
      name: 'cookie-consent',
      value: 'denied%3A1',
      url: 'http://localhost:4310',
    },
  ])
  await page.goto(`/preview/draw${query}`)
  // The development-only Next toolbar is not part of the shipped page.
  await page.addStyleTag({
    content:
      'nextjs-portal, [title="Start feedback mode"] { display: none !important; }',
  })
  await expect(
    page.getByRole('heading', { name: 'Jevoodle', exact: true }),
  ).toBeAttached()
  // One retrying locator avoids waiting for a Draw button that disappears
  // while the startup status switches to the resting screen.
  await expect(
    page
      .getByRole('button', { name: 'Play', exact: true })
      .and(page.locator(':enabled'))
      .or(page.getByRole('heading', { name: 'Jev is resting.' })),
  ).toBeVisible({ timeout: 15000 })
  // Existing site consent UI is unrelated to the game, dismiss when present.
  const reject = page
    .getByRole('button', { name: /reject|necessary only|decline/i })
    .first()
  if (await reject.isVisible()) await reject.click()
}
async function stroke(page: Page, canvas: Locator, points = 24, offset = 0) {
  await canvas.scrollIntoViewIfNeeded()
  const b = (await canvas.boundingBox())!
  await page.mouse.move(b.x + b.width * 0.15, b.y + b.height * (0.3 + offset))
  await page.mouse.down()
  for (let i = 0; i < points; i++)
    await page.mouse.move(
      b.x + b.width * (0.15 + (i / points) * 0.65),
      b.y + b.height * (0.3 + offset + Math.sin(i * 1.5) * 0.12),
    )
  await page.mouse.up()
}
async function win(page: Page, captureWidth?: number) {
  const word = await page.getByTestId('target-word').textContent()
  const capture = captureWidth
    ? page
        .getByTestId('win-moment')
        .waitFor({ state: 'visible', timeout: 15000 })
        .then(async () => {
          await page.waitForTimeout(200)
          await page.screenshot({
            path: `${SCREENSHOTS}/win-${captureWidth}.png`,
          })
        })
    : Promise.resolve()
  await Promise.all([
    stroke(page, page.getByTestId('drawing-canvas'), 40),
    capture,
  ])
  await expect
    .poll(
      () =>
        page.evaluate((previous) => {
          const next = document.querySelector(
            '[data-testid="target-word"]',
          )?.textContent
          return (
            next !== previous ||
            !!document.querySelector('[aria-label="Game results"]')
          )
        }, word),
      { timeout: 15000 },
    )
    .toBe(true)
}
async function largeX(page: Page) {
  const canvas = page.getByTestId('drawing-canvas')
  await canvas.scrollIntoViewIfNeeded()
  const b = (await canvas.boundingBox())!
  for (const reverse of [false, true]) {
    await page.mouse.move(
      b.x + b.width * 0.05,
      b.y + b.height * (reverse ? 0.95 : 0.05),
    )
    await page.mouse.down()
    await page.mouse.move(
      b.x + b.width * 0.95,
      b.y + b.height * (reverse ? 0.05 : 0.95),
      { steps: 8 },
    )
    await page.mouse.up()
  }
}
async function writing(page: Page, nativeBatch = false) {
  const canvas = page.getByTestId('drawing-canvas')
  await canvas.scrollIntoViewIfNeeded()
  const b = (await canvas.boundingBox())!
  if (nativeBatch) {
    // The old Linux WebKit runtime is slow at separate protocol gestures.
    // Dispatch the same 16 short pointer strokes together, keeping the actual
    // drawing handlers and 20-second product timer unchanged.
    await canvas.evaluate((el) => {
      const box = el.getBoundingClientRect()
      el.setPointerCapture = () => {}
      for (let i = 0; i < 16; i++) {
        const x = box.x + box.width * (0.1 + (i % 8) * 0.1)
        const y = box.y + box.height * (0.2 + Math.floor(i / 8) * 0.2)
        for (const type of ['pointerdown', 'pointermove', 'pointerup']) {
          el.dispatchEvent(
            new PointerEvent(type, {
              bubbles: true,
              pointerId: 1,
              pointerType: 'mouse',
              button: 0,
              clientX: x + (type === 'pointerdown' ? 0 : box.width * 0.025),
              clientY: y + (type === 'pointerdown' ? 0 : box.height * 0.035),
            }),
          )
        }
      }
    })
    return
  }
  for (let i = 0; i < 16; i++) {
    const x = b.x + b.width * (0.1 + (i % 8) * 0.1),
      y = b.y + b.height * (0.2 + Math.floor(i / 8) * 0.2)
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + b.width * 0.025, y + b.height * 0.035)
    await page.mouse.up()
  }
}
async function screenshot(page: Page, name: string, width: number) {
  await mkdir(SCREENSHOTS, { recursive: true })
  await page
    .locator('.jevoodle')
    .evaluate((el) =>
      window.scrollTo(0, el.getBoundingClientRect().top + scrollY - 80),
    )
  if (name === 'icl' && width === 390)
    await page
      .locator('.jev-odds-pair')
      .evaluate((el) =>
        window.scrollTo(0, el.getBoundingClientRect().top + scrollY - 100),
      )
  await page.waitForTimeout(800)
  await page.screenshot({
    path: `${SCREENSHOTS}/${name}-${width}.png`,
    fullPage: false,
    animations: 'disabled',
  })
}
for (const width of [360, 390, 1440]) {
  test(`full game and visual states at ${width}`, async ({
    page,
    browserName,
  }) => {
    await page.setViewportSize({
      width,
      height: width === 360 ? 740 : width === 390 ? 844 : 900,
    })
    await open(page)
    const capture = async (name: string) => {
      if (browserName === 'chromium') await screenshot(page, name, width)
    }
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      'content',
      /noindex, nofollow/,
    )
    await expect(
      page.getByRole('button', { name: 'Play', exact: true }),
    ).toBeEnabled()
    await expect(
      page.getByTestId('start-demo').locator('.jev-sketch path').first(),
    ).toBeAttached()
    await page.waitForTimeout(1500)
    await page.getByRole('button', { name: 'Pause demo' }).click()
    await capture('start')
    await page.getByRole('button', { name: 'Play', exact: true }).click()
    await waitForRound(page)
    await expect(page.getByTestId('target-word')).not.toHaveText('Get ready')
    await stroke(page, page.getByTestId('drawing-canvas'), 8)
    await expect(page.locator('.jev-odds-list')).toContainText('bicycle')
    await capture('mid-draw')
    await expect(page.getByRole('switch')).toHaveCount(0)
    await expect(
      page.getByRole('region', { name: 'Jev’s guesses', exact: true }),
    ).toBeVisible()
    await win(page, browserName === 'chromium' ? width : undefined)
    for (let round = 1; round < 6; round++) {
      await waitForRound(page)
      await expect(page.getByTestId('target-word')).not.toHaveText('Get ready')
      await win(page)
    }
    await expect(page.getByTestId('round-result')).toHaveCount(6)
    await expect(page.getByRole('img', { name: /^Drawing twin:/ })).toHaveCount(
      6,
      { timeout: 20000 },
    )
    await page
      .getByRole('region', { name: 'Share card', exact: true })
      .scrollIntoViewIfNeeded()
    await expect(page.getByTestId('share-card')).toBeVisible({
      timeout: 15000,
    })
    await page
      .getByRole('region', { name: 'Share card', exact: true })
      .getByRole('button', { name: 'Share your doodle' })
      .click()
    const downloadPromise = page.waitForEvent('download')
    await page
      .getByRole('region', { name: 'Share card', exact: true })
      .getByRole('button', { name: 'Download image' })
      .click()
    const download = await downloadPromise
    expect(download.suggestedFilename()).toBe('jevoodle.png')
    // Wait for WebKit to finish its blob download before reading the file.
    const png = await readFile((await download.path())!)
    expect(png.subarray(1, 4).toString()).toBe('PNG')
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630])
    if (browserName === 'chromium') {
      await download.saveAs(`${SCREENSHOTS}/share-card-${width}.png`)
      await writeFile(`${SCREENSHOTS}/doodle-card-1200.png`, png)
      await sharp(png)
        .resize(600, 315)
        .toFile(`${SCREENSHOTS}/doodle-card-600.png`)
      await expect(page.getByTestId('game-share-card')).toBeAttached()
      const gamePng = await page
        .getByTestId('game-share-card')
        .evaluate((img: HTMLImageElement) => {
          const canvas = document.createElement('canvas')
          canvas.width = img.naturalWidth
          canvas.height = img.naturalHeight
          canvas.getContext('2d')!.drawImage(img, 0, 0)
          return canvas.toDataURL('image/png').split(',')[1]
        })
      await writeFile(
        `${SCREENSHOTS}/game-card-1200.png`,
        Buffer.from(gamePng, 'base64'),
      )
      await sharp(Buffer.from(gamePng, 'base64'))
        .resize(600, 315)
        .toFile(`${SCREENSHOTS}/game-card-600.png`)
    }
    await capture('end-twins')
    await page.getByRole('button', { name: 'Play again', exact: true }).click()
    await waitForRound(page)
    await expect(page.getByTestId('target-word')).not.toHaveText('Get ready')
    await largeX(page)
    await expect(
      page.getByRole('heading', { name: 'STOP BEING SO NAUGHTY!' }),
    ).toBeVisible()
    await expect(page.getByTestId('drawing-canvas')).toHaveCount(0)
    await capture('naughty')
    await page
      .getByRole('button', { name: 'Back to start', exact: true })
      .click()
    await page
      .getByRole('button', { name: 'Teach Jev a word', exact: true })
      .click()
    await page
      .getByRole('textbox', { name: 'What’s it called?' })
      .fill('floofaloop')
    for (let i = 1; i <= 3; i++)
      await stroke(
        page,
        page.getByRole('img', { name: `Example ${i} canvas`, exact: true }),
        20,
      )
    await capture('teach')
    await page.getByRole('button', { name: 'Teach Jev, then test it' }).click()
    await expect(page.getByTestId('target-word')).toHaveText('Get ready')
    await waitForRound(page)
    await expect(page.getByTestId('target-word')).not.toHaveText('Get ready')
    await win(page)
    await expect(
      page.getByRole('heading', { name: 'You taught Jev a word.' }),
    ).toBeVisible()
    await page.getByRole('button', { name: 'Beat Jev', exact: true }).click()
    await page.getByRole('button', { name: 'Start replay' }).click()
    await page.waitForTimeout(1000)
    await capture('beat')
    await page.getByRole('button', { name: 'I know it!' }).click()
    await page
      .locator('[aria-label="Beat Jev"] .grid.grid-cols-2 button')
      .first()
      .click()
    await expect(
      page.getByRole('heading', { name: /^(It’s|They’re) / }),
    ).toBeVisible()
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true)
  })
}
test('writing overlay, clear recovery, undo, skip and timeout', async ({
  page,
  browserName,
}) => {
  await open(page)
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await waitForRound(page)
  await expect(page.getByTestId('target-word')).not.toHaveText('Get ready')
  await writing(page, browserName === 'webkit')
  await expect(
    page.getByRole('heading', { name: 'Nice try! No writing. Draw it.' }),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Clear and draw again' }).click()
  const canvas = page.getByTestId('drawing-canvas')
  await stroke(page, canvas, 6)
  await page.getByRole('button', { name: 'Undo stroke' }).click()
  await expect(canvas.locator('path')).toHaveCount(0)
  await page.getByRole('button', { name: 'Skip', exact: true }).click()
  await page.getByRole('button', { name: 'Next round' }).click()
  await waitForRound(page)
  await expect(page.getByTestId('target-word')).not.toHaveText('Get ready')
  await expect(page.getByText(/Jev couldn't get it/)).toBeVisible({
    timeout: 25000,
  })
})
test('resting state offers static Beat Jev', async ({ page }) => {
  await open(page, '?mock_resting=1')
  await expect(
    page.getByRole('heading', { name: 'Jev is resting.' }),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Play Beat Jev', exact: true }).click()
  await page.getByRole('button', { name: 'Start replay' }).click()
  await expect(page.getByRole('button', { name: 'I know it!' })).toBeVisible()
})
test('touch input draws without scrolling the page', async ({
  browser,
  browserName,
}) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  })
  const page = await context.newPage()
  await page.goto('http://localhost:4310/preview/draw')
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await waitForRound(page)
  await expect(page.getByTestId('target-word')).not.toHaveText('Get ready')
  const canvas = page.getByTestId('drawing-canvas')
  await canvas.scrollIntoViewIfNeeded()
  const before = await page.evaluate(() => scrollY)
  if (browserName === 'chromium') {
    const session = await context.newCDPSession(page)
    const b = (await canvas.boundingBox())!
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: b.x + 30, y: b.y + 30 }],
    })
    for (let i = 1; i < 25; i++)
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: b.x + 30 + i * 5, y: b.y + 80 + Math.sin(i) * 20 }],
      })
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    })
  } else
    await canvas.evaluate((el) => {
      const b = el.getBoundingClientRect()
      // WebKit does not expose CDP touch gestures. Browser-native PointerEvents
      // exercise the same touch path on both engines; hasTouch is also enabled.
      el.setPointerCapture = () => {}
      el.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          pointerId: 7,
          pointerType: 'touch',
          clientX: b.x + 30,
          clientY: b.y + 30,
        }),
      )
      for (let i = 1; i < 25; i++)
        el.dispatchEvent(
          new PointerEvent('pointermove', {
            bubbles: true,
            pointerId: 7,
            pointerType: 'touch',
            clientX: b.x + 30 + i * 5,
            clientY: b.y + 80 + Math.sin(i) * 20,
          }),
        )
      el.dispatchEvent(
        new PointerEvent('pointerup', {
          bubbles: true,
          pointerId: 7,
          pointerType: 'touch',
          clientX: b.x + 160,
          clientY: b.y + 90,
        }),
      )
    })
  await expect(canvas.locator('path')).toHaveCount(1)
  await expect(canvas).toHaveCSS('touch-action', 'none')
  expect(await page.evaluate(() => scrollY)).toBe(before)
  await expect(page.locator('.jev-odds-list')).toContainText('bicycle')
  await context.close()
})

test('Beat Jev completes six rounds with a summary and share card', async ({
  page,
}) => {
  await open(page)
  await page.getByRole('button', { name: 'Beat Jev', exact: true }).click()
  for (let index = 0; index < 6; index++) {
    await page.getByRole('button', { name: 'Start replay' }).click()
    await page.getByRole('button', { name: 'I know it!' }).click()
    await page
      .locator('[aria-label="Beat Jev"] .grid.grid-cols-2 button')
      .first()
      .click()
    await expect(
      page.getByRole('heading', { name: /^(It’s|They’re) / }),
    ).toBeVisible()
    await page
      .getByRole('button', {
        name: index === 5 ? 'See results' : 'Next sketch',
        exact: true,
      })
      .click()
  }
  await expect(
    page.getByRole('heading', { name: 'Human vs Jev. The results.' }),
  ).toBeVisible()
  await expect(page.locator('.jev-beat-summary article')).toHaveCount(6)
  await page
    .getByRole('region', { name: 'Share card', exact: true })
    .scrollIntoViewIfNeeded()
  await expect(page.getByTestId('share-card')).toBeVisible()
})

test('busy and 409 responses retry the changed drawing', async ({ page }) => {
  await open(page, '?mock_busy=1')
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await waitForRound(page)
  await expect(page.getByTestId('target-word')).not.toHaveText('Get ready')
  await stroke(page, page.getByTestId('drawing-canvas'), 8)
  await expect(
    page.getByText(
      'Jev’s pencils are busy. Keep drawing, another look is on its way.',
    ),
  ).toBeVisible()
  await expect(page.locator('.jev-odds-list')).toContainText('bicycle', {
    timeout: 7000,
  })
  await expect(page.locator('.jev-busy')).toHaveCount(0)
})

test('server error offers Beat Jev', async ({ page }) => {
  await open(page, '?mock_error=1')
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(
    page.getByRole('heading', { name: 'Jev’s line went quiet.' }),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Play Beat Jev', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Start replay' })).toBeVisible()
})

test('skipping the last rounds preserves the game cost', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await waitForRound(page)
  await expect(page.getByTestId('target-word')).not.toHaveText('Get ready')
  await win(page)
  for (let i = 1; i < 6; i++) {
    if (i > 1)
      await page
        .getByRole('button', { name: 'Next round', exact: true })
        .click()
    await waitForRound(page)
    await expect(page.getByTestId('target-word')).not.toHaveText('Get ready')
    await page.getByRole('button', { name: 'Skip', exact: true }).click()
  }
  const seeResults = page.getByRole('button', {
    name: 'See results',
    exact: true,
  })
  if (await seeResults.isVisible()) await seeResults.click()
  await expect(page.getByTestId('game-cost')).toHaveAttribute(
    'data-scope',
    'total',
  )
  const cost = await page.getByTestId('game-cost').textContent()
  expect(Number(cost?.match(/\$(\d+\.\d+)/)?.[1])).toBeGreaterThan(0)
})

test('still drawing gets a confirmation look and advances without another stroke', async ({
  page,
}) => {
  await open(page)
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await waitForRound(page)
  await expect(page.getByTestId('target-word')).not.toHaveText('Get ready')
  await stroke(page, page.getByTestId('drawing-canvas'), 40)
  await expect(page.getByTestId('win-moment')).toBeVisible()
  await expect(page.locator('.jev-speech')).toContainText(
    "I know! It's a bicycle!",
  )
  await expect(page.getByTestId('target-word')).toHaveText('Get ready')
  await expect(page.getByTestId('round-countdown')).toBeVisible()
})

test('real measured data loads lazily and credits the start demo', async ({
  page,
}) => {
  const paths = new Set<string>()
  page.on('request', (r) => {
    if (/\/jevoodle\/beat\//.test(r.url())) paths.add(r.url())
  })
  await open(page)
  await expect(
    page.getByTestId('start-demo').locator('.jev-sketch path').first(),
  ).toBeAttached({ timeout: 15000 })
  expect(paths.size).toBe(3)
  await expect(page.getByTestId('start-demo')).toContainText(
    "Sketches from Google's Quick, Draw! dataset (CC BY 4.0)",
  )
  await page.getByRole('button', { name: 'Beat Jev', exact: true }).click()
  await page.getByRole('button', { name: 'Start replay' }).click()
  await expect(page.getByRole('button', { name: 'I know it!' })).toBeVisible()
  expect(paths.size).toBeLessThanOrEqual(9)
})

test('phone round fits word, canvas, speech and three bars', async ({
  page,
}) => {
  for (const [width, height] of [
    [390, 844],
    [360, 740],
  ]) {
    await page.setViewportSize({ width, height })
    await open(page)
    await page.getByRole('button', { name: 'Play', exact: true }).click()
    await waitForRound(page)
    await expect(page.getByTestId('target-word')).not.toHaveText('Get ready')
    for (const item of [
      page.getByTestId('target-word'),
      page.getByTestId('drawing-canvas'),
      page.locator('.jev-speech'),
      page.locator('.jev-round .jev-odds-list li').nth(2),
    ]) {
      const box = (await item.boundingBox())!
      expect(box.y).toBeGreaterThanOrEqual(0)
      expect(box.y + box.height).toBeLessThanOrEqual(height)
    }
    expect(await page.evaluate(() => scrollY)).toBe(0)
  }
})

test('legacy friend challenge judges its single bar with the returned examples setting', async ({
  page,
}) => {
  await page.goto('/preview/draw/c/examples__?mock_examples=1')
  await page
    .getByRole('button', { name: 'Accept challenge', exact: true })
    .click()
  await waitForRound(page)
  await stroke(page, page.getByTestId('drawing-canvas'), 40)
  await expect(
    page
      .getByRole('region', { name: 'Jev’s guesses', exact: true })
      .locator('li')
      .first(),
  ).toContainText('bicycle')
  await expect(page.locator('.jev-round .jev-odds')).toHaveCount(1)
  await expect(page.getByTestId('win-moment')).toBeVisible()
  await expect(page.getByTestId('target-word')).toHaveText('Get ready')
})

test('reduced motion shows a still demo and a fading win', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await open(page)
  await expect(
    page.getByTestId('start-demo').locator('path').first(),
  ).toBeAttached()
  await expect(page.getByRole('button', { name: 'Pause demo' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await waitForRound(page)
  await expect(page.getByTestId('target-word')).not.toHaveText('Get ready')
  await stroke(page, page.getByTestId('drawing-canvas'), 40)
  await expect(page.getByTestId('win-moment')).toBeVisible()
  await expect(page.locator('.jev-confetti')).toHaveCount(0)
  expect(errors.filter((message) => /hydration/i.test(message))).toEqual([])
  await expect(page.getByTestId('target-word')).toHaveText('Get ready')
})

for (const source of ['end', 'look']) {
  test(`three strikes from ${source} verdicts, no flagged doodles or shares`, async ({
    page,
    browserName,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await open(page, source === 'end' ? '?mock_end_naughty=1' : '')
    await page.getByRole('button', { name: 'Play', exact: true }).click()
    for (let round = 0; round < 3; round++) {
      await waitForRound(page)
      await expect(page.getByTestId('target-word')).not.toHaveText('Get ready')
      if (source === 'end')
        await stroke(page, page.getByTestId('drawing-canvas'), 40)
      else await largeX(page)
      if (round < 2) {
        await expect(page.locator('.jev-naughty')).toContainText(
          source === 'end'
            ? 'hateful symbols, 96% sure'
            : 'hateful symbols, 97% sure',
        )
        await expect(page.getByTestId('win-moment')).toHaveCount(0)
        await expect(page.getByTestId('drawing-canvas')).toHaveCount(0)
        if (round === 0 && source === 'end' && browserName === 'chromium') {
          for (const width of [360, 390, 1440]) {
            await page.setViewportSize({
              width,
              height: width === 360 ? 740 : width === 390 ? 844 : 900,
            })
            await screenshot(page, 'round-end-naughty', width)
          }
        }
        await page
          .getByRole('button', { name: 'Next round', exact: true })
          .click()
      }
    }
    await expect(
      page.getByRole('region', { name: 'Game results', exact: true }),
    ).toBeVisible()
    await expect(
      page.getByText('Three strikes. Your pencil is in detention.'),
    ).toBeVisible()
    await expect(page.getByTestId('round-result')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Share/ })).toHaveCount(0)
    await expect(page.getByRole('img', { name: /^Your / })).toHaveCount(0)
    if (source === 'end' && browserName === 'chromium') {
      for (const width of [360, 390, 1440]) {
        await page.setViewportSize({
          width,
          height: width === 360 ? 740 : width === 390 ? 844 : 900,
        })
        await screenshot(page, 'three-strikes', width)
      }
    }
  })
}

for (const legacy of [false, true]) {
  test(`stored lost drawings have twins and ${legacy ? 'guess-only' : 'complete'} accounting`, async ({
    page,
  }) => {
    await open(
      page,
      `?mock_lost=1&mock_twin_delay=1${legacy ? '&mock_legacy=1' : ''}`,
    )
    await page.getByRole('button', { name: 'Play', exact: true }).click()
    for (let i = 0; i < 6; i++) {
      await waitForRound(page)
      await expect(page.getByTestId('target-word')).not.toHaveText('Get ready')
      if (i === 0) await stroke(page, page.getByTestId('drawing-canvas'), 40)
      await page.getByRole('button', { name: 'Skip', exact: true }).click()
      if (i < 5)
        await page
          .getByRole('button', { name: 'Next round', exact: true })
          .click()
    }
    await expect(page.getByTestId('game-cost')).toHaveAttribute(
      'data-scope',
      'pending',
    )
    await expect(page.getByTestId('game-cost')).toContainText('still adding up')
    await expect(
      page.getByRole('button', { name: 'Share my game', exact: true }),
    ).toBeDisabled()
    await expect(page.getByRole('img', { name: /^Drawing twin:/ })).toHaveCount(
      1,
      { timeout: 15000 },
    )
    await expect(page.getByTestId('game-cost')).toHaveAttribute(
      'data-scope',
      legacy ? 'guesses' : 'total',
    )
    await expect(
      page.getByText('A few more lines would help find a twin.'),
    ).toHaveCount(5)
    await expect(
      page.getByText('Three strikes.', { exact: false }),
    ).toHaveCount(0)
    await page.getByText('Under the hood · game cost').click()
    const guesses = Number(
      await page.getByTestId('game-cost').getAttribute('data-guesses-cost'),
    )
    const total = Number(
      await page.getByTestId('game-cost').getAttribute('data-cost'),
    )
    expect(total).toBeCloseTo(guesses + (legacy ? 0 : 0.00012), 6)
    await expect(page.getByTestId('share-card')).toBeAttached()
    await expect(
      page.getByRole('region', { name: 'Share card', exact: true }),
    ).toContainText('Share your doodle')
    await page
      .getByRole('button', { name: 'Share your doodle', exact: true })
      .click()
    await expect(page.getByTestId('share-text')).toContainText(
      'http://localhost:4310/preview/draw',
    )
    await page
      .getByTestId('twin')
      .getByRole('button', { name: 'Report', exact: true })
      .click()
    await expect(page.getByTestId('twin')).toContainText(
      'Reported. This twin is out of the pool.',
    )
    expect(
      Number(await page.getByTestId('game-cost').getAttribute('data-cost')),
    ).toBe(total)
  })
}

// Review regressions use the browser mock only. No game tokens are printed.
async function recordMock(page: Page) {
  await page.addInitScript(() => {
    const events: { path: string; body?: unknown }[] = []
    Object.assign(window, { mockEvents: events })
    window.addEventListener('jevoodle:mock', (event) =>
      events.push((event as CustomEvent).detail),
    )
  })
}
async function mockBodies(page: Page, path: string) {
  return page.evaluate(
    (path) =>
      (
        window as unknown as {
          mockEvents: { path: string; body: Record<string, unknown> }[]
        }
      ).mockEvents
        .filter((e) => e.path === path)
        .map((e) => e.body),
    path,
  )
}
async function begin(page: Page, query = '') {
  await open(page, query)
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(page.getByTestId('target-word')).toBeFocused()
  await waitForRound(page)
  await expect(page.getByTestId('target-word')).not.toHaveText('Get ready')
}

test('approved notice, privacy links, concise intro and stable live region', async ({
  page,
}) => {
  await open(page)
  await expect(
    page.getByText(
      "Drawings you make are saved with a random player ID, not your name or email. Other players may see them as someone's drawing twin, and anyone with a link you share or a challenge you send can see the drawings in it. Your best scores appear on the leaderboards under a made-up name. If you change it, everyone can see the new name with your scores and Daily drawings.",
      { exact: false },
    ),
  ).toHaveCount(1)
  await expect(
    page.locator('.jevoodle a[href="https://www.eventum.ai/privacy"]'),
  ).toHaveCount(2)
  await expect(page.getByRole('switch')).toHaveCount(0)
  await expect(
    page.getByText('You draw. Jev guesses.', { exact: true }),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await waitForRound(page)
  await expect(page.getByTestId('target-word')).not.toHaveText('Get ready')
  await page
    .locator('.jev-speech')
    .evaluate((node) => Object.assign(window, { speechNode: node }))
  await stroke(page, page.getByTestId('drawing-canvas'), 12)
  await expect(page.locator('.jev-odds-list')).toContainText('bicycle')
  expect(
    await page
      .locator('.jev-speech')
      .evaluate(
        (node) =>
          node === (window as unknown as { speechNode: Element }).speechNode,
      ),
  ).toBe(true)
})

test('low budget retains a words-only drawing without a preference switch', async ({
  page,
}) => {
  await recordMock(page)
  await open(page, '?mock_icl_unavailable=1')
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await waitForRound(page)
  await stroke(page, page.getByTestId('drawing-canvas'), 12)
  await expect(page.getByRole('switch')).toHaveCount(0)
  await expect
    .poll(async () => (await mockBodies(page, '/look')).length)
    .toBeGreaterThan(0)
  expect(
    (await mockBodies(page, '/look')).every((body) => body.icl === false),
  ).toBe(true)
  await expect(page.getByTestId('drawing-canvas').locator('path')).toHaveCount(
    1,
  )
})

for (const fault of [
  'mock_end_retry',
  'mock_end_manual',
  'mock_end_response_lost',
]) {
  test(`final save retains its exact payload through ${fault}`, async ({
    page,
  }) => {
    await recordMock(page)
    await begin(page, `?${fault}=1`)
    await stroke(page, page.getByTestId('drawing-canvas'), 12)
    await page.getByRole('button', { name: 'Skip', exact: true }).click()
    if (fault === 'mock_end_manual') {
      await expect(
        page.getByRole('button', { name: 'Retry saving round' }),
      ).toBeVisible()
      await expect(
        page.getByTestId('drawing-canvas').locator('path'),
      ).toHaveCount(1)
      expect((await mockBodies(page, '/round/end')).length).toBe(3)
      await page.getByRole('button', { name: 'Retry saving round' }).click()
    }
    await expect(
      page.getByRole('button', { name: 'Next round', exact: true }),
    ).toBeVisible({ timeout: 10000 })
    const bodies = await mockBodies(page, '/round/end')
    expect(bodies.length).toBe(
      fault === 'mock_end_manual' ? 4 : fault === 'mock_end_retry' ? 3 : 2,
    )
    expect(
      bodies.every(
        (body) => JSON.stringify(body) === JSON.stringify(bodies[0]),
      ),
    ).toBe(true)
    await page.getByRole('button', { name: 'Next round', exact: true }).click()
    await expect(page.getByTestId('target-word')).toHaveText('Get ready')
    await expect(page.getByTestId('target-word')).toBeFocused()
  })
}

test('look recovery is bounded and permanent or hidden-word errors do not retry', async ({
  page,
}) => {
  await recordMock(page)
  await begin(page, '?mock_look_retry=1')
  await stroke(page, page.getByTestId('drawing-canvas'), 12)
  await expect(
    page.getByRole('button', { name: 'Retry connection', exact: true }),
  ).toBeVisible()
  expect((await mockBodies(page, '/look')).length).toBe(3)
  await expect(page.getByTestId('drawing-canvas').locator('path')).toHaveCount(
    1,
  )
  await page
    .getByRole('button', { name: 'Retry connection', exact: true })
    .click()
  await expect(page.locator('.jev-odds-list')).toContainText('bicycle')
  for (const fault of ['mock_permanent', 'mock_teach_hidden']) {
    await begin(page, `?${fault}=1`)
    await stroke(page, page.getByTestId('drawing-canvas'), 8)
    await expect(
      page.getByText(
        fault === 'mock_teach_hidden'
          ? 'This taught word is no longer available.'
          : 'This round cannot continue. Your drawing is still here.',
      ),
    ).toBeVisible()
    await page.waitForTimeout(1200)
    expect((await mockBodies(page, '/look')).length).toBe(1)
    await expect(
      page.getByRole('button', { name: 'Retry connection', exact: true }),
    ).toHaveCount(0)
  }
})

test('failed status has Retry, and a late resting status cannot interrupt Beat', async ({
  page,
}) => {
  await page.goto('/preview/draw?mock_status_retry=1')
  await expect(
    page.getByRole('button', { name: 'Retry connection', exact: true }),
  ).toBeVisible({ timeout: 10000 })
  await page
    .getByRole('button', { name: 'Retry connection', exact: true })
    .click()
  await expect(
    page.getByRole('button', { name: 'Play', exact: true }),
  ).toBeEnabled()
  await page.goto('/preview/draw?mock_status_slow=1&mock_resting=1')
  await page.getByRole('button', { name: 'Beat Jev', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Start replay' })).toBeVisible()
  await page.waitForTimeout(3000)
  await expect(page.getByRole('button', { name: 'Start replay' })).toBeVisible()
})

for (const scope of ['network', 'global', 'provider']) {
  test(`resting ${scope} shows the correct message and optional local reset`, async ({
    page,
    browserName,
  }) => {
    await open(page, `?mock_resting=1&mock_resting_scope=${scope}`)
    await expect(
      page.getByText(
        scope === 'network'
          ? 'Jev has been very busy on your network today. Come back tomorrow.'
          : scope === 'provider'
            ? 'Jev is taking a break. Please try again later.'
            : "Jev has used up today's doodle budget. Play Beat Jev, it's free, or come back tomorrow.",
      ),
    ).toBeVisible()
    await expect(page.getByText(/^Back at /)).toHaveCount(
      scope === 'provider' ? 0 : 1,
    )
    if (scope === 'network' && browserName === 'chromium')
      for (const width of [360, 390, 1440]) {
        await page.setViewportSize({
          width,
          height: width === 360 ? 740 : width === 390 ? 844 : 900,
        })
        await screenshot(page, 'network-resting', width)
      }
    await page.getByRole('button', { name: 'Play Beat Jev' }).click()
    await expect(
      page.getByRole('button', { name: 'Start replay' }),
    ).toBeVisible()
  })
}

test('last admitted resting look stops paid looks but still finishes its round', async ({
  page,
}) => {
  await recordMock(page)
  await begin(page, '?mock_rest_after=1&mock_resting_scope=network')
  await stroke(page, page.getByTestId('drawing-canvas'), 8)
  await expect(
    page.getByText(
      'Jev has been very busy on your network today. Come back tomorrow.',
    ),
  ).toBeVisible()
  await expect
    .poll(async () => (await mockBodies(page, '/round/end')).length)
    .toBe(1)
  await page.waitForTimeout(1000)
  expect((await mockBodies(page, '/look')).length).toBe(1)
  await page.getByRole('button', { name: 'Play Beat Jev' }).click()
  await expect(page.getByRole('button', { name: 'Start replay' })).toBeVisible()
})

test('safety signals match repeated category occurrences and readable labels use ink', async ({
  page,
}) => {
  await begin(page, '?mock_safety=1&mock_lost=1')
  await stroke(page, page.getByTestId('drawing-canvas'), 8)
  await expect(page.locator('.jev-odds-list')).toContainText('bicycle')
  await page.locator('.jev-hood > summary').click()
  await page.getByText('Safety questions', { exact: true }).click()
  const values = await page.locator('.jev-hood li strong').allTextContents()
  expect(values.slice(0, 4)).toEqual(['20%', '30%', '40%', '50%'])
})

for (const fault of ['mock_twin_retry', 'mock_twin_timeout']) {
  test(`twin ${fault} is not no-match and can retry the same saved drawing`, async ({
    page,
  }) => {
    await recordMock(page)
    await begin(page, `?mock_lost=1&${fault}=1`)
    await stroke(page, page.getByTestId('drawing-canvas'), 12)
    for (let i = 0; i < 6; i++) {
      if (i) await waitForRound(page)
      await expect(page.getByTestId('target-word')).not.toHaveText('Get ready')
      await page.getByRole('button', { name: 'Skip', exact: true }).click()
      if (i < 5)
        await page
          .getByRole('button', { name: 'Next round', exact: true })
          .click()
    }
    await expect(
      page.getByText('The twin search could not finish. Try again.'),
    ).toBeVisible({ timeout: 25000 })
    if (fault === 'mock_twin_timeout') {
      await expect(page.getByTestId('game-cost')).toHaveAttribute(
        'data-scope',
        'guesses',
      )
      await page.waitForTimeout(1200)
    }
    await page.getByRole('button', { name: 'Retry twin' }).click()
    await expect(page.getByRole('img', { name: /^Drawing twin:/ })).toHaveCount(
      1,
      { timeout: 10000 },
    )
    await expect(page.getByTestId('game-cost')).toHaveAttribute(
      'data-scope',
      'total',
    )
    const paths = await page.evaluate(() =>
      (window as unknown as { mockEvents: { path: string }[] }).mockEvents
        .filter((e) => e.path.startsWith('/twin/'))
        .map((e) => e.path),
    )
    expect(new Set(paths).size).toBe(1)
  })
}

async function nativeScribble(canvas: Locator, points: number) {
  await canvas.evaluate((node, count) => {
    const svg = node as SVGSVGElement
    svg.setPointerCapture = () => {}
    const b = svg.getBoundingClientRect()
    for (let i = 0; i < count; i++)
      svg.dispatchEvent(
        new PointerEvent(i ? 'pointermove' : 'pointerdown', {
          bubbles: true,
          pointerId: 19,
          pointerType: 'pen',
          clientX: b.x + b.width * (i % 2 ? 0.85 : 0.15),
          clientY: b.y + b.height * (0.15 + (i % 97) / 140),
        }),
      )
    svg.dispatchEvent(
      new PointerEvent('pointerup', {
        bubbles: true,
        pointerId: 19,
        pointerType: 'pen',
        clientX: b.x + b.width * 0.85,
        clientY: b.y + b.height * 0.85,
      }),
    )
  }, points)
}

test('point cap includes pointer-down and Teach shares its allowance', async ({
  page,
}) => {
  await recordMock(page)
  await begin(page, '?mock_lost=1')
  const canvas = page.getByTestId('drawing-canvas')
  await nativeScribble(canvas, 4000)
  await nativeScribble(canvas, 2)
  await expect(canvas.locator('path')).toHaveCount(1)
  await page.getByRole('button', { name: 'Skip', exact: true }).click()
  await expect(
    page.getByRole('button', { name: 'Next round', exact: true }),
  ).toBeVisible()
  const ends = await mockBodies(page, '/round/end')
  const strokes = ends[0].strokes as { x: number[] }[]
  expect(strokes.reduce((n, s) => n + s.x.length, 0)).toBeLessThanOrEqual(4000)
  await page.getByRole('button', { name: 'Back to start', exact: true }).click()
  await page
    .getByRole('button', { name: 'Teach Jev a word', exact: true })
    .click()
  await page
    .getByRole('textbox', { name: 'What’s it called?' })
    .fill('scribble')
  for (let i = 1; i <= 3; i++)
    await nativeScribble(
      page.getByRole('img', { name: `Example ${i} canvas`, exact: true }),
      1500,
    )
  await page.getByRole('button', { name: 'Teach Jev, then test it' }).click()
  await expect
    .poll(async () => (await mockBodies(page, '/teach')).length)
    .toBe(1)
  const examples = (await mockBodies(page, '/teach'))[0].examples as {
    x: number[]
  }[][]
  expect(
    examples.reduce((n, e) => n + e.reduce((sum, s) => sum + s.x.length, 0), 0),
  ).toBeLessThanOrEqual(4000)
  await expect(page.getByRole('switch')).toHaveCount(0)
  await expect(
    page.getByRole('region', { name: 'With your three examples', exact: true }),
  ).toBeVisible()
})

test('pen replaces an active palm, ignores other touches and recovers after lost capture', async ({
  page,
}) => {
  await begin(page, '?mock_lost=1')
  const canvas = page.getByTestId('drawing-canvas')
  await canvas.evaluate((node) => {
    const svg = node as SVGSVGElement,
      b = svg.getBoundingClientRect()
    svg.setPointerCapture = () => {}
    const send = (type: string, id: number, pointerType: string, x: number) =>
      svg.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerId: id,
          pointerType,
          clientX: b.x + x,
          clientY: b.y + 50,
        }),
      )
    send('pointerdown', 1, 'touch', 20)
    send('pointermove', 1, 'touch', 30)
    send('pointerdown', 2, 'pen', 100)
    send('pointermove', 2, 'pen', 120)
    send('pointerdown', 3, 'touch', 200)
    send('pointermove', 3, 'touch', 220)
    send('pointerup', 2, 'pen', 140)
  })
  await expect(canvas.locator('path')).toHaveCount(1)
  const d = await canvas.locator('path').getAttribute('d')
  expect(Number(d!.match(/^M([0-9.]+)/)![1])).toBeGreaterThan(200)
  await canvas.evaluate((node) => {
    const svg = node as SVGSVGElement,
      b = svg.getBoundingClientRect()
    const send = (type: string, id: number) =>
      svg.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerId: id,
          pointerType: 'touch',
          clientX: b.x + 40,
          clientY: b.y + 60,
        }),
      )
    send('pointerdown', 4)
    send('pointerdown', 5)
    send('lostpointercapture', 5)
    send('pointercancel', 4)
    send('pointerdown', 6)
    send('lostpointercapture', 6)
    send('pointerdown', 7)
    send('pointerup', 7)
  })
  await expect(canvas.locator('path')).toHaveCount(4)
})

test('every Beat Jev word has sketches Jev gets right, and only those can be served', async () => {
  const index = JSON.parse(await readFile('public/jevoodle/beat.json', 'utf8'))
  const kept: number[] = []
  for (const file of index.files as { word: string; path: string }[]) {
    const drawings = JSON.parse(
      await readFile('public/jevoodle/' + file.path, 'utf8'),
    ).drawings as MeasuredSketch[]
    const right = drawings.map(normalizeSketch).filter(jevGetsIt)
    expect(right.length, file.word).toBeGreaterThan(0)
    for (const sketch of right) {
      expect(buzzTime(sketch), sketch.id).not.toBeNull()
      expect(sketch.timeline.at(-1)!.odds.ranked[0].label).toBe(file.word)
    }
    kept.push(right.length)
  }
  expect(kept).toHaveLength(50)
  expect(kept.reduce((a, b) => a + b)).toBe(300)
})

test('Beat serves only sketches Jev gets right; its card keeps the recorded guesses and focus works by keyboard', async ({
  page,
}) => {
  const file = JSON.parse(
    await readFile('public/jevoodle/beat/airplane.json', 'utf8'),
  )
  const sketch = (id: string) => {
    const found = file.drawings.find((s: { id: string }) => s.id === id)
    expect(found).toBeTruthy()
    return found
  }
  // Jev never gets the first one: it ends on helicopter. It gets the second after 4.5 seconds.
  const never = sketch('qd-6206860652707840'),
    right = sketch('qd-4832903450066944')
  await page.route('**/jevoodle/beat.json', (route) =>
    route.fulfill({
      json: {
        drawings: Array.from({ length: 12 }, (_, i) => (i % 2 ? right : never)),
      },
    }),
  )
  await page.addInitScript(() => {
    const words: string[] = []
    Object.assign(window, { cardWords: words })
    const original = CanvasRenderingContext2D.prototype.fillText
    CanvasRenderingContext2D.prototype.fillText = function (
      ...args: Parameters<typeof original>
    ) {
      words.push(args[0])
      return original.apply(this, args)
    }
  })
  await open(page, '?mock_beat=busy')
  await page.getByRole('button', { name: 'Beat Jev', exact: true }).click()
  for (let i = 0; i < 6; i++) {
    await page.getByRole('button', { name: 'Start replay' }).click()
    await expect(page.getByRole('button', { name: 'I know it!' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-beat-answer]').first()).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.locator('[data-beat-answer]').nth(1)).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(page.locator('[data-beat-answer]').first()).toBeFocused()
    await page.getByRole('button', { name: 'airplane', exact: true }).focus()
    await page.keyboard.press('Space')
    await expect(page.getByText('You beat Jev to it!')).toBeVisible()
    await expect(
      page.getByRole('heading', { name: 'It’s an airplane.', exact: true }),
    ).toBeVisible()
    await expect(page.locator('.jev-play-grid')).not.toContainText(
      'no correct guess',
    )
    await expect(page.locator('.jev-play-grid')).toContainText('Jev: 4.5 s.')
    await expect(page.locator('[data-beat-next]')).toBeFocused()
    await page.keyboard.press('Enter')
  }
  await expect(page.getByTestId('share-card')).toBeAttached()
  const words = await page.evaluate(
    () => (window as unknown as { cardWords: string[] }).cardWords,
  )
  expect(words).toContain('Jev: 4.5 s')
  expect(words).toContain('see saw?')
  expect(words).toContain('AIRPLANE!')
  expect(words).not.toContain('Jev: no guess')
  expect(words).not.toContain('helicopter?')
  expect(words).toContain('Jev cost: under $0.0001')
})
