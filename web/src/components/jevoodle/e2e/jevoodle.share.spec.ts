import { waitForRound } from './round-flow'
import { test, expect, type Page } from './browser'
import { mkdir, writeFile } from 'node:fs/promises'
import sharp from 'sharp'
import {
  article,
  learning,
  intents,
  videoPosts,
  videoCaption,
  shareCopy,
  shareTitle,
  type PublicShare,
} from '../sharing'
const SHOTS =
  process.env.JEVOODLE_SCREEN_DIR ||
  '/tmp/jevoodle-public-check'
const BASE = 'http://localhost:4310/preview/draw',
  MOCK = 'http://localhost:4311'
test.setTimeout(120000)
test.use({ actionTimeout: 15000 })
test.beforeEach(async ({ context }) => {
  await context.route(
    /^https:\/\/(?:www\.)?(?:x\.com|facebook\.com|linkedin\.com|instagram\.com|tiktok\.com|wa\.me)(?:\/|$)/,
    (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><title>Site stub</title>',
      }),
  )
})
async function open(page: Page, path = BASE) {
  page.on('pageerror', (e) => console.log(e.stack || e.message))
  await page.context().addCookies([
    {
      name: 'cookie-consent',
      value: 'denied%3A1',
      url: 'http://localhost:4310',
    },
  ])
  const response = await page.goto(path)
  await page.addStyleTag({
    content:
      'nextjs-portal,[title="Start feedback mode"]{display:none!important}',
  })
  return response
}
async function draw(page: Page, label = 'Drawing canvas') {
  const canvas = page.getByRole('img', { name: label, exact: true })
  await canvas.scrollIntoViewIfNeeded()
  const b = (await canvas.boundingBox())!
  const shape = [
    [0.42, 0.16],
    [0.58, 0.16],
    [0.58, 0.33],
    [0.71, 0.33],
    [0.71, 0.62],
    [0.5, 0.85],
    [0.29, 0.62],
    [0.29, 0.33],
    [0.42, 0.33],
    [0.42, 0.16],
  ]
  await page.mouse.move(
    b.x + b.width * shape[0][0],
    b.y + b.height * shape[0][1],
  )
  await page.mouse.down()
  for (let j = 0; j < shape.length - 1; j++)
    for (let i = 1; i <= 5; i++) {
      const x =
        shape[j][0] +
        ((shape[j + 1][0] - shape[j][0]) * i) / 5 +
        Math.sin(i) * 0.008
      const y =
        shape[j][1] +
        ((shape[j + 1][1] - shape[j][1]) * i) / 5 +
        Math.cos(i) * 0.008
      await page.mouse.move(b.x + b.width * x, b.y + b.height * y)
    }
  await page.mouse.up()
}
async function result(page: Page, query = '', drawnRounds = 1) {
  await open(page, BASE + query)
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(page.getByTestId('round-countdown')).toBeVisible({
    timeout: 10000,
  })
  await waitForRound(page)
  await expect(page.getByTestId('target-word')).not.toHaveText('Get ready')
  await draw(page)
  await expect(page.getByTestId('target-word')).toHaveText('Get ready')
  for (let i = 1; i < 6; i++) {
    await waitForRound(page)
    await expect(page.getByTestId('target-word')).not.toHaveText('Get ready')
    if (i < drawnRounds) {
      await draw(page)
      await expect(page.getByTestId('target-word')).toHaveText('Get ready')
      continue
    }
    await page.getByRole('button', { name: 'Skip', exact: true }).click()
    await page
      .getByRole('button', {
        name: i === 5 ? 'See results' : 'Next round',
        exact: true,
      })
      .click()
  }
  await expect(page.getByTestId('share-card')).toBeAttached()
}
async function screenshot(page: Page, name: string) {
  await mkdir(SHOTS, { recursive: true })
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }))
    await page.waitForTimeout(250)
    await page.screenshot({ path: `${SHOTS}/h-${name}-${width}.png` })
  }
}
async function cardCapture(page: Page, name: string) {
  const download = page.waitForEvent('download')
  await page
    .getByRole('region', { name: 'Share card', exact: true })
    .getByRole('button', { name: 'Download image', exact: true })
    .click()
  const file = `${SHOTS}/h-download-${name}-1200.png`
  await (await download).saveAs(file)
  await sharp(file)
    .resize(600, 315)
    .toFile(`${SHOTS}/h-download-${name}-600.png`)
}
test('articles, capitalized names and exact copy', () => {
  for (const [word, a] of [
    ['apple', 'an'],
    ['hourglass', 'an'],
    ['honest', 'an'],
    ['heir', 'an'],
    ['unicorn', 'a'],
    ['user', 'a'],
    ['euro', 'a'],
    ['one', 'a'],
    ['bicycle', 'a'],
  ])
    expect(article(word)).toBe(a)
  expect(intents('Name & space?', 'https://example.test/s/ab_C12def3')).toEqual(
    {
      x: 'https://x.com/intent/tweet?text=Name+%26+space%3F&url=https%3A%2F%2Fexample.test%2Fs%2Fab_C12def3&via=EventumAI',
      facebook:
        'https://www.facebook.com/sharer/sharer.php?u=https%3A%2F%2Fexample.test%2Fs%2Fab_C12def3',
      whatsapp:
        'https://wa.me/?text=Name+%26+space%3F+https%3A%2F%2Fexample.test%2Fs%2Fab_C12def3',
      linkedin:
        'https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fexample.test%2Fs%2Fab_C12def3',
    },
  )
  expect(
    videoPosts('Name & space?', 'https://example.test/s/ab_C12def3'),
  ).toEqual({
    x: 'https://x.com/intent/tweet?text=Name+%26+space%3F&url=https%3A%2F%2Fexample.test%2Fs%2Fab_C12def3&via=EventumAI',
    facebook: 'https://www.facebook.com/',
    linkedin: 'https://www.linkedin.com/feed/',
    instagram: 'https://www.instagram.com/',
    tiktok: 'https://www.tiktok.com/upload',
    whatsapp:
      'https://wa.me/?text=Name+%26+space%3F+https%3A%2F%2Fexample.test%2Fs%2Fab_C12def3',
  })
  const daily = 'Jevoodle #1\njevoodle.com/daily'
  expect(videoPosts(daily, 'https://example.test/s/ab_C12def3').whatsapp).toBe(
    'https://wa.me/?text=Jevoodle+%231%0Ajevoodle.com%2Fdaily',
  )
  expect(videoCaption(daily, 'https://example.test/s/ab_C12def3')).toBe(daily)
  expect(
    videoCaption('Name & space?', 'https://example.test/s/ab_C12def3'),
  ).toBe('Name & space? https://example.test/s/ab_C12def3')
  expect(learning('Zibloop')).toBe('to recognize Zibloop')
  expect(learning('dreidel')).toBe('what a dreidel is')
  const base: PublicShare = {
    kind: 'doodle',
    word: 'bicycle',
    outcome: 'won',
    elapsed_ms: 2400,
    trail: ['cat', 'giraffe', 'bicycle'],
    strokes: [],
  }
  expect(shareCopy(base)).toBe(
    'Jev guessed my bicycle in 2.4 seconds. Can you draw one faster? #Jevoodle',
  )
  expect(shareCopy({ ...base, outcome: 'timeout' })).toBe(
    'My bicycle stumped Jev. It thought it was a giraffe. Can you stump it too? #Jevoodle',
  )
  expect(shareCopy({ ...base, outcome: 'timeout', trail: [] })).toBe(
    'My bicycle stumped Jev. Can you stump it too? #Jevoodle',
  )
  expect(shareCopy({ ...base, kind: 'teach', name: 'Zibloop' })).toContain(
    'I taught Jev to recognize Zibloop!',
  )
  expect(
    shareCopy({ ...base, kind: 'challenge', name: 'hourglass' }),
  ).toContain("Jev learned what an hourglass is from a friend's 3 drawings")
  expect(
    shareTitle({ ...base, kind: 'teach', name: 'dreidel', outcome: 'timeout' }),
  ).toBe('I tried to teach Jev what a dreidel is…')
})
test('menu creates once, encodes every intent and records events without identity', async ({
  page,
  browserName,
  request,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'open', {
      value: (...args: unknown[]) => {
        ;(window as unknown as { opened: unknown[][] }).opened ??= []
        ;(window as unknown as { opened: unknown[][] }).opened.push(args)
      },
    })
  })
  await result(page, '?mock_share_slow=1')
  const region = page.getByRole('region', { name: 'Share card', exact: true })
  await region.getByRole('button', { name: 'Share your doodle' }).click()
  await expect(region.getByText('Making your link…')).toBeVisible()
  await expect(region.getByRole('button', { name: 'Post on X' })).toBeDisabled()
  await expect(region.getByRole('button', { name: 'Post on X' })).toBeEnabled({
    timeout: 10000,
  })
  const text = await region.getByTestId('share-text').innerText(),
    url = text.split(' ').at(-1)!,
    copy = text.slice(0, -url.length - 1),
    expected = intents(copy, url)
  const before = (await (await request.get(`${MOCK}/_observed`)).json()).calls
    .length
  for (const [title, key] of [
    ['Post on X', 'x'],
    ['Share on Facebook', 'facebook'],
    ['WhatsApp', 'whatsapp'],
    ['LinkedIn', 'linkedin'],
  ] as const) {
    await region.getByRole('button', { name: title, exact: true }).click()
    const opened = await page.evaluate(() =>
      (window as unknown as { opened: string[][] }).opened.at(-1),
    )
    expect(opened).toEqual([expected[key], '_blank', 'noopener'])
  }
  await region.getByRole('button', { name: 'Share your doodle' }).click()
  await region.getByRole('button', { name: 'Share your doodle' }).click()
  expect(
    (await (await request.get(`${MOCK}/_observed`)).json()).calls.length,
  ).toBe(before)
  const observed = await (await request.get(`${MOCK}/_observed`)).json()
  expect(
    observed.events.every(
      (event: Record<string, unknown>) =>
        Object.keys(event).sort().join(',') === 'event,id',
    ),
  ).toBe(true)
  if (browserName === 'chromium') {
    await region.scrollIntoViewIfNeeded()
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
      await region.evaluate((el) =>
        window.scrollTo(
          0,
          el.getBoundingClientRect().top + window.scrollY - 90,
        ),
      )
      await page.screenshot({ path: `${SHOTS}/h-menu-${width}.png` })
    }
  }
})
for (const reason of ['safety', 'hidden', 'accused', 'not_found', 'not_owner'])
  test(`share refusal ${reason} retains download and copy`, async ({
    page,
  }) => {
    await result(page, `?mock_share_refuse=${reason}`)
    const region = page.getByRole('region', { name: 'Share card', exact: true })
    await region.getByRole('button', { name: 'Share your doodle' }).click()
    await expect(
      region.getByText(
        reason === 'safety'
          ? 'Jev would rather keep this one between us.'
          : `Cannot share: ${reason}.`,
      ),
    ).toBeVisible()
    await expect(
      region.getByRole('button', { name: 'Post on X' }),
    ).toBeDisabled()
    await expect(
      region.getByRole('button', { name: 'Download image' }),
    ).toBeEnabled()
    await expect(
      region.getByRole('button', { name: 'Copy text' }),
    ).toBeEnabled()
    await expect(region.getByTestId('share-text')).toContainText(BASE)
    const download = page.waitForEvent('download')
    await region.getByRole('button', { name: 'Download image' }).click()
    expect((await download).suggestedFilename()).toBe('jevoodle.png')
  })
for (const kind of ['doodle', 'game', 'teach', 'challenge', 'beat'])
  test(`public ${kind}: server HTML, preview, replay and image`, async ({
    page,
    request,
    browserName,
  }) => {
    const id = kind.padEnd(10, '_'),
      url = `${BASE}/s/${id}`
    for (const ua of ['Twitterbot/1.0', 'facebookexternalhit/1.1']) {
      const response = await request.get(url, { headers: { 'User-Agent': ua } })
      expect(response.status()).toBe(200)
      const html = await response.text()
      expect(html).toContain('property="og:title"')
      expect(html).toContain('property="og:description"')
      expect(html).toContain('property="og:image:width" content="1200"')
      expect(html).toContain('property="og:image:height" content="630"')
      expect(html).toContain('property="og:image:alt"')
      expect(html).toContain('<article')
      expect(html).toContain('<svg')
      expect(html).toContain(`content="${url}"`)
      expect(html).toContain('content="summary_large_image"')
      expect(html).toContain('content="@EventumAI"')
      expect(html).toContain('noindex, nofollow')
      expect(html).toContain(`${url}/opengraph-image`)
    }
    const image = await request.get(`${url}/opengraph-image`)
    expect(image.status()).toBe(200)
    const bytes = await image.body()
    expect(bytes.subarray(1, 4).toString()).toBe('PNG')
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([
      1200, 630,
    ])
    expect(bytes.length).toBeLessThan(300000)
    expect(image.headers()['cache-control']).toContain('s-maxage=540')
    const viewsBefore = (
      await (await request.get(`${MOCK}/_observed`)).json()
    ).events.filter(
      (e: { id: string; event: string }) => e.id === id && e.event === 'view',
    ).length
    await open(page, url)
    await expect
      .poll(
        async () =>
          (await (await request.get(`${MOCK}/_observed`)).json()).events.filter(
            (e: { id: string; event: string }) =>
              e.id === id && e.event === 'view',
          ).length,
      )
      .toBe(viewsBefore + 1)
    await expect(page.getByTestId('public-share')).toBeVisible()
    await page.getByRole('button', { name: 'Replay', exact: true }).click()
    await expect(
      page.getByRole('button', { name: 'Replay', exact: true }),
    ).toBeDisabled()
    await expect(
      page.getByRole('link', {
        name:
          kind === 'teach' || kind === 'challenge'
            ? 'Draw a dreidel for Jev'
            : 'Play Jevoodle',
        exact: true,
      }),
    ).toBeVisible()
    if (browserName === 'chromium') {
      await expect(
        page.getByRole('button', { name: 'Replay', exact: true }),
      ).toBeEnabled({ timeout: 25000 })
      await screenshot(page, `share-${kind}`)
      await writeFile(`${SHOTS}/h-card-${kind}-1200.png`, bytes)
      await sharp(bytes)
        .resize(600, 315)
        .toFile(`${SHOTS}/h-card-${kind}-600.png`)
    }
  })
test('gone shares and images return real 404', async ({ page, request }) => {
  const url = `${BASE}/s/zzzzzzzzzz`
  expect((await request.get(url, { timeout: 45000 })).status()).toBe(404)
  expect((await request.get(`${url}/opengraph-image`)).status()).toBe(404)
  expect((await open(page, url))?.status()).toBe(404)
  await expect(
    page.getByRole('heading', { name: 'This doodle is gone' }),
  ).toBeVisible()
})
test('Teach, share, friend challenge and share result', async ({
  page,
  browserName,
  request,
}) => {
  await open(page)
  await page
    .getByRole('button', { name: 'Teach Jev a word', exact: true })
    .click()
  await page.getByRole('textbox', { name: 'What’s it called?' }).fill('dreidel')
  for (let i = 1; i <= 3; i++) await draw(page, `Example ${i} canvas`)
  await page.getByRole('button', { name: 'Teach Jev, then test it' }).click()
  await expect(page.getByTestId('round-countdown')).toBeVisible({
    timeout: 10000,
  })
  await waitForRound(page)
  await expect(page.getByTestId('target-word')).not.toHaveText('Get ready')
  await draw(page)
  await expect(
    page.getByRole('region', { name: 'Game results', exact: true }),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Share your result' }).click()
  await expect(page.getByRole('button', { name: 'Post on X' })).toBeEnabled()
  const text = await page.getByTestId('share-text').innerText()
  expect(text).toContain('I taught Jev what a dreidel is!')
  const url = text.split(' ').at(-1)!
  if (browserName === 'chromium') await cardCapture(page, 'teach')
  await open(page, url)
  await page.evaluate(() => localStorage.removeItem('jevoodle.client_id'))
  await page
    .getByRole('link', { name: 'Draw a dreidel for Jev', exact: true })
    .click()
  await expect(page.getByText('How your friend drew it')).toBeVisible({
    timeout: 20000,
  })
  if (browserName === 'chromium') await screenshot(page, 'challenge-start')
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await waitForRound(page)
  await expect(page.getByTestId('target-word')).not.toHaveText('Get ready')
  await expect(
    page.getByRole('region', {
      name: "With your friend's three examples",
      exact: true,
    }),
  ).toBeVisible()
  await expect(page.getByTestId('round-countdown')).toHaveCount(0)
  if (browserName === 'chromium') await screenshot(page, 'challenge-round')
  await draw(page)
  await expect(
    page.getByRole('region', { name: 'Game results', exact: true }),
  ).toBeVisible()
  await expect(page.getByText(/Your friend's took/)).toBeVisible()
  if (browserName === 'chromium') await screenshot(page, 'challenge-result')
  await page.getByRole('button', { name: 'Share your result' }).click()
  await expect(page.getByRole('button', { name: 'Post on X' })).toBeEnabled()
  await expect(page.getByTestId('share-text')).toContainText(
    "from a friend's 3 drawings",
  )
  if (browserName === 'chromium') await cardCapture(page, 'challenge')
  const calls = (await (await request.get(`${MOCK}/_observed`)).json()).calls
  expect(calls.at(-1).kind).toBe('challenge')
  const shared = (await page.getByTestId('share-text').innerText())
    .split(' ')
    .at(-1)!
  await open(page, shared)
  await page.getByRole('button', { name: 'Report', exact: true }).click()
  await expect(
    page.getByRole('heading', { name: 'This doodle is gone' }),
  ).toBeVisible()
})
test('withdrawn challenge has the dedicated message', async ({ page }) => {
  await open(page, `${BASE}?teach=missing`)
  await expect(
    page.getByRole('heading', { name: 'This word was taken down' }),
  ).toBeVisible()
  await expect(page.getByRole('link', { name: 'Play Jevoodle' })).toBeVisible()
})

test('game menu, clipboard and native sharing carry the server link and PNG', async ({
  page,
  request,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text: string) => {
          Object.assign(window, { copiedText: text })
        },
      },
    })
    Object.defineProperty(navigator, 'canShare', { value: () => true })
    Object.defineProperty(navigator, 'share', {
      value: async (data: ShareData) => {
        Object.assign(window, {
          nativeData: {
            text: data.text,
            url: data.url,
            files: data.files?.map((f) => ({
              name: f.name,
              type: f.type,
              size: f.size,
            })),
          },
        })
      },
    })
  })
  await result(page)
  const game = page.getByRole('region', {
    name: 'Game share card',
    exact: true,
  })
  await game.getByRole('button', { name: 'Share my game' }).click()
  await expect(game.getByRole('button', { name: 'Post on X' })).toBeEnabled()
  const calls = (await (await request.get(`${MOCK}/_observed`)).json()).calls
  expect(calls.at(-1).kind).toBe('game')
  const text = await game.getByTestId('share-text').innerText(),
    url = text.split(' ').at(-1)!
  await game.getByRole('button', { name: 'Copy link', exact: true }).click()
  expect(await page.evaluate(() => Reflect.get(window, 'copiedText'))).toBe(url)
  await game.getByRole('button', { name: 'Copy text', exact: true }).click()
  expect(await page.evaluate(() => Reflect.get(window, 'copiedText'))).toBe(
    text,
  )
  await game.getByRole('button', { name: 'More…', exact: true }).click()
  const native = await page.evaluate(() => Reflect.get(window, 'nativeData'))
  expect(native.url).toBe(url)
  expect(`${native.text} ${native.url}`).toBe(text)
  expect(native.files[0]).toMatchObject({
    name: 'jevoodle.png',
    type: 'image/png',
  })
  expect(native.files[0].size).toBeGreaterThan(1000)
  await expect
    .poll(async () => {
      const events = (await (await request.get(`${MOCK}/_observed`)).json())
        .events
      return events
        .filter((e: { id: string }) => e.id === url.split('/').at(-1))
        .map((e: { event: string }) => e.event)
    })
    .toEqual(['copy_link', 'copy_text', 'native'])
})
test('Beat shares the bundled sketch reference and integer milliseconds', async ({
  page,
  request,
}) => {
  await open(page, BASE + '?mock_beat=busy')
  await page.getByRole('button', { name: 'Beat Jev', exact: true }).click()
  for (let i = 0; i < 6; i++) {
    await page.getByRole('button', { name: 'Start replay' }).click()
    await page.getByRole('button', { name: 'I know it!' }).click()
    await page.locator('[data-beat-answer]').first().click()
    await page
      .getByRole('button', {
        name: i === 5 ? 'See results' : 'Next sketch',
        exact: true,
      })
      .click()
  }
  await page.getByRole('button', { name: 'Share the outcome' }).click()
  await expect(page.getByRole('button', { name: 'Post on X' })).toBeEnabled()
  const calls = (await (await request.get(`${MOCK}/_observed`)).json()).calls,
    body = calls.at(-1)
  expect(body.kind).toBe('beat')
  expect(body).not.toHaveProperty('strokes')
  expect(
    body.beat.player_ms === null || Number.isInteger(body.beat.player_ms),
  ).toBe(true)
  expect(Number.isInteger(body.beat.jev_ms)).toBe(true)
  const url = (await page.getByTestId('share-text').innerText())
    .split(' ')
    .at(-1)!
  await open(page, url)
  await expect(
    page.getByText("Sketches from Google's Quick, Draw! dataset (CC BY 4.0)"),
  ).toBeVisible()
  await expect(
    page.locator('[data-testid="public-share"] svg path').first(),
  ).toBeAttached()
})

test('Teach miss with a capital name and accused game round keep public cards honest', async ({
  page,
  request,
  browserName,
}) => {
  for (const [id, name] of [
    ['teachmiss_', 'teach-miss'],
    ['voidgame__', 'game-voided'],
  ]) {
    await open(page, `${BASE}/s/${id}`)
    await expect(page.getByTestId('public-share')).not.toContainText('Jev cost')
    if (id === 'teachmiss_')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        'I tried to teach Jev to recognize Captain Marshmallow…',
      )
    else {
      await expect(
        page.getByText('This round stays out of the sketchbook.'),
      ).toBeVisible()
      await expect(
        page.locator('.jev-public-round').nth(1).locator('svg'),
      ).toHaveCount(0)
      await expect(page.locator('.jev-public-round').nth(1)).not.toContainText(
        'Stumped',
      )
    }
    const response = await request.get(`${BASE}/s/${id}/opengraph-image`)
    expect(response.status()).toBe(200)
    const bytes = await response.body()
    expect(bytes.length).toBeLessThan(300000)
    if (browserName === 'chromium') {
      await writeFile(`${SHOTS}/h-card-${name}-1200.png`, bytes)
      await sharp(bytes)
        .resize(600, 315)
        .toFile(`${SHOTS}/h-card-${name}-600.png`)
    }
  }
})
test('withdrawn word during a challenge preserves the drawing and offers Play Jevoodle', async ({
  page,
}) => {
  await open(page, `${BASE}?teach=mock-lesson&mock_teach_hidden=1`)
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await waitForRound(page)
  await expect(page.getByTestId('target-word')).not.toHaveText('Get ready')
  await draw(page)
  await expect(page.locator('.jev-round [role="alert"]')).toContainText(
    'This word was taken down',
  )
  await expect(
    page.getByTestId('drawing-canvas').locator('path').first(),
  ).toBeAttached()
  await page.getByRole('button', { name: 'Play Jevoodle', exact: true }).click()
  await expect(
    page.getByRole('button', { name: 'Play', exact: true }),
  ).toBeEnabled()
  expect(new URL(page.url()).searchParams.has('teach')).toBe(false)
})

async function makeMenuVideo(page: Page) {
  await result(page)
  const region = page.getByRole('region', {
    name: 'Share card',
    exact: true,
  })
  await region.getByRole('button', { name: 'Share your doodle' }).click()
  await expect(region.getByRole('button', { name: 'Post on X' })).toBeEnabled()
  const replay = region.locator('.jev-video')
  test.skip(
    !(await replay
      .getByRole('button', { name: 'Download video', exact: true })
      .isVisible()),
    'No supported browser encoder',
  )
  await replay
    .getByRole('button', { name: 'Download video', exact: true })
    .click()
  await replay.getByRole('button', { name: 'Make replay video' }).click()
  await expect(replay.locator('video')).toBeVisible({ timeout: 40000 })
  return {
    replay,
    caption: await region.getByTestId('share-text').innerText(),
  }
}

test('replay posting downloads the file, opens X and Facebook and records events', async ({
  page,
  context,
  browserName,
  request,
}, testInfo) => {
  test.skip(!testInfo.project.name.endsWith('1440'), 'Computer layout at 1440')
  test.skip(
    browserName === 'webkit' && process.env.JEVOODLE_WEBKIT_NO_ENCODER === '1',
    'No supported browser encoder',
  )
  if (browserName === 'chromium')
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const { replay, caption } = await makeMenuVideo(page)
  const group = replay.getByRole('group', {
    name: 'Post the video',
    exact: true,
  })
  await expect(group.getByRole('button')).toHaveText([
    'X',
    'Facebook',
    'LinkedIn',
    'Instagram',
    'TikTok',
    'WhatsApp',
  ])
  for (const label of [
    'X',
    'Facebook',
    'LinkedIn',
    'Instagram',
    'TikTok',
    'WhatsApp',
  ])
    await expect(
      group.getByRole('button', {
        name: `Post the video on ${label}`,
        exact: true,
      }),
    ).toBeVisible()
  const normalDownload = page.waitForEvent('download')
  await replay
    .getByRole('button', { name: 'Download video', exact: true })
    .last()
    .click()
  const filename = (await normalDownload).suggestedFilename()
  expect(filename).toMatch(/^jevoodle\.(mp4|webm)$/)
  const download = page.waitForEvent('download'),
    popup = context.waitForEvent('page')
  await group
    .getByRole('button', { name: 'Post the video on X', exact: true })
    .click()
  expect((await download).suggestedFilename()).toBe(filename)
  const tab = await popup
  await tab.waitForURL('https://x.com/intent/tweet?**')
  const url = caption.split(' ').at(-1)!,
    text = caption.slice(0, -url.length - 1)
  expect(tab.url()).toBe(videoPosts(text, url).x)
  await expect(group.getByRole('status')).toHaveText(
    'The video is downloading. Add it to your post on X.',
  )
  await expect
    .poll(
      async () =>
        (await (await request.get(`${MOCK}/_observed`)).json()).events.filter(
          (event: { event: string; id: string }) =>
            event.event === 'x' && event.id === url.split('/').at(-1),
        ).length,
    )
    .toBeGreaterThan(0)
  await tab.close()
  if (browserName === 'chromium') {
    await page.bringToFront()
    const facebook = context.waitForEvent('page')
    await group
      .getByRole('button', {
        name: 'Post the video on Facebook',
        exact: true,
      })
      .click()
    const fb = await facebook
    await fb.waitForURL('https://www.facebook.com/')
    await expect(group.getByRole('status')).toHaveText(
      'The video is downloading and your caption is copied. On Facebook, start a post, add the video and paste the caption.',
    )
    await fb.close()
    await page.bringToFront()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      caption,
    )
  }
  await mkdir(SHOTS, { recursive: true })
  await replay.screenshot({
    path: `${SHOTS}/r-video-desktop-${browserName}.png`,
  })
})

test('replay posting keeps downloads and selectable captions when clipboard fails', async ({
  page,
  context,
  browserName,
}, testInfo) => {
  test.skip(
    browserName !== 'chromium' || !testInfo.project.name.endsWith('1440'),
    'Clipboard failure in desktop Chromium',
  )
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: () => Promise.reject(new Error('Denied')) },
    })
  })
  const { replay, caption } = await makeMenuVideo(page)
  const group = replay.getByRole('group', {
    name: 'Post the video',
    exact: true,
  })
  for (const [label, destination, sentence] of [
    [
      'Facebook',
      'https://www.facebook.com/',
      'On Facebook, start a post, add the video and paste the caption.',
    ],
    [
      'LinkedIn',
      'https://www.linkedin.com/feed/',
      'On LinkedIn, start a post, add the video and paste the caption.',
    ],
    [
      'Instagram',
      'https://www.instagram.com/',
      'On Instagram, create a post, add the video and paste the caption.',
    ],
    [
      'TikTok',
      'https://www.tiktok.com/upload',
      'On TikTok, upload the video and paste the caption.',
    ],
  ]) {
    const download = page.waitForEvent('download'),
      popup = context.waitForEvent('page')
    await group
      .getByRole('button', {
        name: `Post the video on ${label}`,
        exact: true,
      })
      .click()
    expect((await download).suggestedFilename()).toMatch(
      /^jevoodle\.(mp4|webm)$/,
    )
    const tab = await popup
    await tab.waitForURL(destination)
    await expect(group.getByRole('status')).toHaveText(
      `The video is downloading. Copy your caption: ${caption} ${sentence}`,
    )
    await expect(group.locator('.select-all')).toHaveText(caption)
    await tab.close()
  }
})

test.describe('phone replay sharing', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  })
  for (const acceptsFiles of [true, false])
    test(`phone replay with file sharing ${acceptsFiles}`, async ({
      page,
      browserName,
    }, testInfo) => {
      test.skip(
        browserName !== 'chromium' || !testInfo.project.name.endsWith('390'),
        'Touch phone in Chromium at 390',
      )
      await page.addInitScript((accepts) => {
        Object.defineProperty(navigator, 'canShare', {
          value: (data: ShareData) => accepts && !!data.files?.length,
        })
        Object.defineProperty(navigator, 'share', {
          value: async (data: ShareData) => {
            Object.assign(window, {
              replayShare: {
                title: data.title,
                text: data.text,
                url: data.url,
                files: data.files?.map((f) => ({
                  name: f.name,
                  size: f.size,
                  type: f.type,
                })),
              },
            })
          },
        })
      }, acceptsFiles)
      const { replay, caption } = await makeMenuVideo(page)
      expect(
        await page.evaluate(() => matchMedia('(pointer: coarse)').matches),
      ).toBe(true)
      const group = replay.getByRole('group', {
        name: 'Post the video',
        exact: true,
      })
      if (!acceptsFiles) {
        await expect(group.getByRole('button')).toHaveCount(6)
        return
      }
      await expect(group).toHaveCount(0)
      await expect(
        replay.getByText(
          "Opens your phone's share menu with the video attached, for apps like Instagram, TikTok, X and WhatsApp.",
        ),
      ).toBeVisible()
      const buttons = replay.getByRole('button')
      expect((await buttons.allTextContents()).slice(-2)).toEqual([
        'Share video',
        'Download video',
      ])
      await expect(
        replay.getByRole('button', { name: 'Share video', exact: true }),
      ).toHaveClass(/bg-bg-coral/)
      await expect(
        replay
          .getByRole('button', { name: 'Download video', exact: true })
          .last(),
      ).toHaveClass(/border-border-silver/)
      await replay
        .getByRole('button', { name: 'Share video', exact: true })
        .click()
      const data = await page.evaluate(() => Reflect.get(window, 'replayShare'))
      expect(data).toMatchObject({ title: 'Jevoodle', text: caption })
      expect(data.url).toBeUndefined()
      expect(data.files).toHaveLength(1)
      expect(data.files[0].size).toBeGreaterThan(0)
      expect(data.files[0].name).toMatch(/^jevoodle\.(mp4|webm)$/)
      await mkdir(SHOTS, { recursive: true })
      await replay.screenshot({ path: `${SHOTS}/r-video-phone.png` })
    })
})

test('round replay posts that round caption and the public base before a link exists', async ({
  page,
  context,
  browserName,
}) => {
  test.skip(
    browserName === 'webkit' && process.env.JEVOODLE_WEBKIT_NO_ENCODER === '1',
    'No supported browser encoder',
  )
  await result(page, '', 2)
  const card = page.getByTestId('round-result').nth(1),
    replay = card.locator('.jev-video')
  test.skip(
    !(await replay
      .getByRole('button', { name: 'Replay video', exact: true })
      .isVisible()),
    'No supported browser encoder',
  )
  const word = await card.getByRole('heading').innerText()
  const elapsed = (
    await card.locator('.typ-caption').first().innerText()
  ).match(/([\d.]+) s/i)![1]
  const caption = `Jev guessed my ${word} in ${elapsed} seconds. Can you draw one faster? #Jevoodle`
  await replay
    .getByRole('button', { name: 'Replay video', exact: true })
    .click()
  await replay.getByRole('button', { name: 'Make replay video' }).click()
  await expect(replay.locator('video')).toBeVisible({ timeout: 40000 })
  const popup = context.waitForEvent('page')
  await replay
    .getByRole('button', { name: 'Post the video on X', exact: true })
    .click()
  const tab = await popup
  await tab.waitForURL('https://x.com/intent/tweet?**')
  expect(tab.url()).toBe(videoPosts(caption, BASE).x)
  await tab.close()
})
