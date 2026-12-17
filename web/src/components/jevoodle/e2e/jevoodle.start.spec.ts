import { test, expect, type Page } from './browser'
import { standaloneHost } from './host-page'
import { waitForRound } from './round-flow'
import { simplify } from '../strokes'
import { drawPrompt, DRAW_ARTICLE_OVERRIDES } from '../draw-prompt'
import { existsSync, readFileSync } from 'node:fs'
const deck: { labels: { label: string }[] } = JSON.parse(
  readFileSync('src/components/jevoodle/e2e/fixtures/deck-copy.json', 'utf8'),
)
import { mkdir } from 'node:fs/promises'

const SHOTS =
  process.env.JEVOODLE_SCREEN_DIR ||
  '/tmp/jevoodle-public-check'
test.setTimeout(120000)
test.beforeEach(async ({ page, request }) => {
  await request.post('http://localhost:4311/_competition-reset', { data: {} })
  await standaloneHost(page)
  await page.addInitScript(() => {
    Object.assign(window, { calls: [] })
    window.addEventListener('jevoodle:mock', (event) => {
      const detail = (event as CustomEvent).detail
      ;(window as unknown as { calls: unknown[] }).calls.push({
        ...detail,
        at: performance.now(),
      })
    })
  })
})
test.afterEach(async ({ page }) =>
  page.unrouteAll({ behavior: 'ignoreErrors' }),
)
async function calls(page: Page, path: string) {
  return page.evaluate(
    (path) =>
      (
        window as unknown as {
          calls: { path: string; body: Record<string, unknown>; at: number }[]
        }
      ).calls.filter((c) => c.path === path),
    path,
  )
}
async function open(page: Page, suffix = '') {
  await page.goto('/preview/draw' + suffix)
}
async function draw(page: Page, label?: string) {
  const canvas = label
    ? page.getByRole('img', { name: label, exact: true })
    : page.getByTestId('drawing-canvas')
  const b = (await canvas.boundingBox())!
  await page.mouse.move(b.x + b.width * 0.2, b.y + b.height * 0.4)
  await page.mouse.down()
  for (let i = 1; i <= 12; i++)
    await page.mouse.move(
      b.x + b.width * (0.2 + i / 25),
      b.y + b.height * (0.4 + Math.sin(i / 2) * 0.12),
    )
  await page.mouse.up()
}
async function illustratedDrawing(page: Page) {
  const label = (await page.getByTestId('target-word').innerText()).replace(
    'Tricky ',
    '',
  )
  const file = `public/jevoodle/beat/${label}.json`
  const seeds = JSON.parse(
    readFileSync(
      'src/components/jevoodle/e2e/fixtures/jevoodle-seeds.json',
      'utf8',
    ),
  ).drawings
  const sample = existsSync(file)
    ? JSON.parse(readFileSync(file, 'utf8')).drawings[0]
    : seeds.find((d: { word: string }) => d.word === label)
  // The old mock's giraffe is not in the real 100-word decks. This small test
  // drawing supplies its neck, body and legs; other sketches are bundled data.
  const strokes: { x: number[]; y: number[] }[] = sample?.strokes || [
    {
      x: [
        250, 250, 620, 620, 730, 730, 670, 670, 620, 620, 520, 520, 480, 480,
        350, 350, 300, 300, 250,
      ],
      y: [
        800, 550, 550, 180, 180, 250, 250, 650, 650, 850, 850, 650, 650, 650,
        650, 850, 850, 650, 650,
      ],
    },
  ]
  if (!sample)
    for (const [cx, cy] of [
      [420, 590],
      [560, 590],
      [650, 390],
    ])
      strokes.push({
        x: Array.from(
          { length: 25 },
          (_, i) => cx + 60 * Math.cos((i * Math.PI) / 12),
        ),
        y: Array.from(
          { length: 25 },
          (_, i) => cy + 60 * Math.sin((i * Math.PI) / 12),
        ),
      })
  const sampled = strokes.map((stroke) =>
    simplify({ ...stroke, t: stroke.x.map((_, i) => i) }, 3),
  )
  await page.getByTestId('drawing-canvas').evaluate(async (canvas, strokes) => {
    const box = canvas.getBoundingClientRect()
    canvas.setPointerCapture = () => {}
    let points = 0
    const send = (type: string, x: number, y: number) =>
      canvas.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerId: 1,
          pointerType: 'mouse',
          button: 0,
          clientX: box.x + box.width * (0.05 + (x / 1000) * 0.9),
          clientY: box.y + box.height * (0.05 + (y / 1000) * 0.9),
        }),
      )
    for (const stroke of strokes) {
      send('pointerdown', stroke.x[0], stroke.y[0])
      for (let i = 1; i < stroke.x.length; i++) {
        send('pointermove', stroke.x[i], stroke.y[i])
        // Two visibly growing early looks, before completing the replay, also
        // exercise the mock's Daily paste check without bypassing it.
        if (++points === 5 || points === 10)
          await new Promise((resolve) => setTimeout(resolve, 650))
      }
      send('pointerup', stroke.x.at(-1)!, stroke.y.at(-1)!)
    }
  }, sampled)
}
async function finish(page: Page, rounds: number, illustrated = false) {
  for (let i = 0; i < rounds; i++) {
    await waitForRound(page)
    if (illustrated && i < rounds - 1) {
      await illustratedDrawing(page)
      await expect(page.getByTestId('win-moment')).toBeVisible()
      await expect(page.getByTestId('round-countdown')).toBeVisible()
      continue
    } else await draw(page)
    await page.getByRole('button', { name: 'Skip', exact: true }).click()
    await page
      .getByRole('button', {
        name: i === rounds - 1 ? 'See results' : 'Next round',
        exact: true,
      })
      .click()
  }
}
async function boards(page: Page) {
  for (const name of ['Today’s leaderboard', 'All-time leaderboard']) {
    const board = page.getByRole('region', { name, exact: true })
    await expect(
      board.getByRole('cell', { name: 'Maya', exact: true }),
    ).toBeVisible({ timeout: 15000 })
    await expect(
      board.getByRole('link', { name: 'Full leaderboard' }),
    ).toHaveAttribute('href', '/leaderboard')
  }
  const first = (await page
    .getByRole('region', { name: 'Today’s leaderboard', exact: true })
    .boundingBox())!
  const second = (await page
    .getByRole('region', { name: 'All-time leaderboard', exact: true })
    .boundingBox())!
  if (page.viewportSize()!.width >= 1025)
    expect(Math.abs(first.y - second.y)).toBeLessThan(2)
  else expect(second.y).toBeGreaterThanOrEqual(first.y + first.height)
  await expect(page.getByRole('tablist')).toHaveCount(0)
}
async function shot(page: Page, name: string, fullPage = false) {
  await mkdir(SHOTS, { recursive: true })
  await page.screenshot({
    path: `${SHOTS}/${name}.png`,
    fullPage,
    animations: 'disabled',
  })
}

test('simple start, one click, visible countdown and a prompt that never blocks the pencil', async ({
  page,
  browserName,
}, info) => {
  const width = info.project.use.viewport!.width
  const demo = JSON.parse(
    readFileSync('public/jevoodle/beat/bicycle.json', 'utf8'),
  ).drawings.find((d: { id: string }) => d.id === 'qd-4515216731668480')
  await page.route('**/jevoodle/beat.json', (route) =>
    route.fulfill({ json: { version: 1, drawings: [demo, demo, demo] } }),
  )
  await open(page)
  await expect(
    page.getByText('You draw. Jev guesses.', { exact: true }),
  ).toBeVisible()
  await expect(page.getByRole('switch')).toHaveCount(0)
  await expect(page.getByRole('combobox')).toHaveCount(0)
  await expect(
    page.getByRole('link', { name: 'Learn more about Jev' }),
  ).toHaveAttribute('href', '/jev')
  await expect(
    page.getByRole('link', { name: 'Leaderboard', exact: true }),
  ).toHaveAttribute('href', '/leaderboard')
  for (const name of [
    'Daily',
    'Challenge a friend',
    'Teach Jev a word',
    'Beat Jev',
  ])
    await expect(page.getByRole('button', { name, exact: true })).toBeVisible()
  await expect(
    page.getByTestId('start-demo').locator('path').first(),
  ).toBeAttached()
  await page.waitForTimeout(6500)
  await page.getByRole('button', { name: 'Pause demo' }).click()
  for (const item of [
    page.locator('.jev-title'),
    page.locator('.jev-start-tagline'),
    page.getByTestId('start-demo'),
    page.getByRole('button', { name: 'Play', exact: true }),
  ]) {
    const b = (await item.boundingBox())!
    expect(b.y).toBeGreaterThanOrEqual(0)
    expect(b.y + b.height).toBeLessThanOrEqual(
      info.project.use.viewport!.height,
    )
  }
  if (browserName === 'chromium') await shot(page, `start-${width}`)
  await page.clock.install()
  // Leave time for the browser call so the pause target cannot already be past.
  await page.clock.pauseAt(new Date(Date.now() + 1000))
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await page.clock.runFor(250)
  await expect(page.getByTestId('target-word')).toHaveText('Get ready', {
    timeout: 15000,
  })
  await expect(page.getByTestId('round-countdown')).toHaveText('3')
  expect(await calls(page, '/round/start')).toHaveLength(0)
  await page.clock.runFor(1000)
  await expect(page.getByTestId('round-countdown')).toHaveText('2')
  await page.clock.runFor(500)
  await expect(page.locator('.jev-round > [aria-live=polite]')).toHaveText('2')
  if (browserName === 'chromium' && width === 390)
    await shot(page, 'countdown-390')
  await page.clock.runFor(500)
  await expect(page.getByTestId('round-countdown')).toHaveText('1')
  await page.clock.runFor(1250)
  await waitForRound(page)
  await page.clock.runFor(450)
  const starts = await calls(page, '/round/start'),
    games = await calls(page, '/game')
  expect(starts).toHaveLength(1)
  expect(starts[0].at - games[0].at).toBeGreaterThanOrEqual(2900)
  expect(games[0].body).toMatchObject({
    deck: 'everyday',
    icl: false,
    reveal: 'round',
  })
  await expect(page.getByTestId('draw-prompt')).toHaveText('Draw a bicycle')
  await expect(page.getByTestId('draw-prompt')).toHaveCSS(
    'pointer-events',
    'none',
  )
  if (browserName === 'chromium') await shot(page, `prompt-${width}`)
  await page.clock.resume()
  await draw(page)
  await expect(page.getByTestId('draw-prompt')).toHaveCount(0)
  await expect(page.getByTestId('target-word')).toHaveText('bicycle')
  await expect(
    page.getByRole('button', { name: 'Go', exact: true }),
  ).toHaveCount(0)
  if (browserName === 'chromium' && width === 390)
    await shot(page, 'playing-390')
})

test('hidden countdown pauses, reduced motion swaps plain numbers, and prompt expires', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await open(page)
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(page.getByTestId('round-countdown')).toHaveText('3')
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', {
      value: true,
      configurable: true,
    })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForTimeout(3300)
  expect(await calls(page, '/round/start')).toHaveLength(0)
  await expect(page.getByTestId('round-countdown')).toHaveText('3')
  await expect(page.getByTestId('round-countdown')).toHaveCSS(
    'transform',
    'none',
  )
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', {
      value: false,
      configurable: true,
    })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(page.getByTestId('round-countdown')).toHaveText('2')
  await expect(page.getByTestId('round-countdown')).toHaveCSS(
    'transform',
    'none',
  )
  await waitForRound(page)
  await expect(page.getByTestId('draw-prompt')).toBeVisible()
  await expect(page.getByTestId('draw-prompt')).toHaveCount(0, {
    timeout: 3500,
  })
  await expect(page.getByTestId('target-word')).toHaveText('bicycle')
})

for (const mode of [
  'classic',
  'daily',
  'duel',
  'teach',
  'challenge',
] as const) {
  test(`${mode} counts down, uses the right judging setting and finishes with both boards`, async ({
    page,
    browserName,
  }, info) => {
    if (mode === 'daily')
      await page.clock.install({ time: new Date('2026-12-11T18:00:00Z') })
    await open(
      page,
      mode === 'daily'
        ? '/daily'
        : mode === 'duel'
          ? '/c/examples__?mock_examples=1'
          : mode === 'challenge'
            ? '?teach=mock-lesson'
            : '',
    )
    if (mode === 'teach') {
      await page
        .getByRole('button', { name: 'Teach Jev a word', exact: true })
        .click()
      await page
        .getByRole('textbox', { name: 'What’s it called?' })
        .fill('zibloop')
      for (let i = 1; i <= 3; i++) await draw(page, `Example ${i} canvas`)
      await page
        .getByRole('button', { name: 'Teach Jev, then test it' })
        .click()
    } else
      await page
        .getByRole('button', {
          name:
            mode === 'daily'
              ? 'Play today’s Daily'
              : mode === 'duel'
                ? 'Accept challenge'
                : 'Play',
          exact: true,
        })
        .click()
    await expect(page.getByTestId('round-countdown')).toHaveText('3')
    await waitForRound(page)
    const game = (await calls(page, '/game'))[0].body
    expect(game.icl).toBe(mode === 'duel')
    if (mode === 'teach' || mode === 'challenge')
      await expect(page.getByTestId('draw-prompt')).toHaveText(
        mode === 'teach' ? 'Draw “zibloop”' : 'Draw “dreidel”',
      )
    await expect(page.locator('.jev-round .jev-odds')).toHaveCount(1)
    const rounds =
      mode === 'teach' || mode === 'challenge' ? 1 : mode === 'daily' ? 5 : 6
    await finish(page, rounds, mode === 'classic' || mode === 'daily')
    await boards(page)
    if (mode === 'classic' || mode === 'daily') {
      await expect(
        page.getByRole('heading', {
          name: 'Put your name on the leaderboard?',
        }),
      ).toHaveCount(0)
      for (const title of ['Today’s leaderboard', 'All-time leaderboard']) {
        const own = page
          .getByRole('region', { name: title, exact: true })
          .getByRole('row', { name: 'Your ranking' })
        await expect(own).toHaveClass('jev-own-row')
        await expect(
          own.getByRole('button', {
            name: 'Electric Badger, change your name',
            exact: true,
          }),
        ).toBeVisible()
        await expect(
          own.getByRole('button', { name: 'Report', exact: true }),
        ).toHaveCount(0)
      }
    }
    if (mode === 'teach' || mode === 'challenge') {
      await expect(
        page.getByRole('region', { name: 'Leaderboard name', exact: true }),
      ).toHaveCount(0)
      await expect(
        page.getByRole('button', { name: /leaderboard name/ }),
      ).toHaveCount(0)
    }
    if (mode === 'daily') {
      await expect(
        page
          .getByRole('region', { name: 'Results leaderboards', exact: true })
          .getByRole('button', { name: 'Electric Badger, change your name' }),
      ).toHaveCount(2)
      await expect(
        page.getByText('1 day streak', { exact: false }),
      ).toBeVisible()
      await expect(
        page.getByRole('button', { name: "Play today's Daily", exact: true }),
      ).toHaveCount(0)
    } else {
      await expect(
        page.getByRole('button', { name: "Play today's Daily", exact: true }),
      ).toBeVisible()
    }
    await expect(page.getByTestId('game-cost')).toHaveAttribute(
      'data-scope',
      'total',
      { timeout: 25000 },
    )
    if (browserName === 'chromium' && (mode === 'classic' || mode === 'daily'))
      await shot(
        page,
        `results-${mode}-${info.project.use.viewport!.width}`,
        true,
      )
    if (mode === 'classic') {
      const resultBoards = page.getByRole('region', {
        name: 'Results leaderboards',
        exact: true,
      })
      await mkdir(SHOTS, { recursive: true })
      const boardBox = (await resultBoards.boundingBox())!
      await page.screenshot({
        animations: 'disabled',
        fullPage: true,
        clip: {
          x: 0,
          y: boardBox.y + (await page.evaluate(() => scrollY)),
          width: page.viewportSize()!.width,
          height: boardBox.height,
        },
        path: `${SHOTS}/regular-boards-${info.project.use.viewport!.width}.png`,
      })
      await expect(
        resultBoards.getByRole('button', { name: /change your name/ }),
      ).toHaveCount(2)
      await page
        .getByRole('button', { name: 'Play again', exact: true })
        .click()
      await expect(page.getByTestId('round-countdown')).toHaveText('3')
      expect(await calls(page, '/game')).toHaveLength(2)
      await finish(page, 6)
      await boards(page)
      await expect(
        page.getByRole('heading', {
          name: 'Put your name on the leaderboard?',
        }),
      ).toHaveCount(0)
      await expect(
        page.getByRole('button', {
          name: 'Electric Badger, change your name',
          exact: true,
        }),
      ).toHaveCount(2)
    }
    if (mode === 'teach') expect(await calls(page, '/teach')).toHaveLength(1)
  })
}

test('boards show ten entries including unnamed players, own highlight, outside rank, drawings and independent recovery', async ({
  page,
}) => {
  let dailyFails = true
  await page.route('**/__mock/v1/leaderboard/*?*', async (route) => {
    const daily = route.request().url().includes('/daily?')
    if (daily && dailyFails)
      return route.fulfill({ status: 503, json: { error: 'unavailable' } })
    const entries = Array.from({ length: 12 }, (_, i) => ({
      name: i === 1 ? null : `Friendly Fox ${i + 1}`,
      named: false,
      player_hash: `p${i}`,
      rank: i + 1,
      entry_id: 'entry-maya',
      score: 8000 - i,
      words: 5,
      mode: 'daily',
      solved: 5,
    }))
    await route.fulfill({
      json: {
        entries,
        players: 100,
        you: daily
          ? { ...entries[0] }
          : { ...entries[0], name: null, player_hash: 'outside', rank: 37 },
      },
    })
  })
  await open(page, '?teach=mock-lesson')
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await finish(page, 1)
  const daily = page.getByRole('region', {
    name: 'Today’s leaderboard',
    exact: true,
  })
  const alltime = page.getByRole('region', {
    name: 'All-time leaderboard',
    exact: true,
  })
  await expect(
    daily.getByRole('button', { name: 'Retry Daily board' }),
  ).toBeVisible()
  await expect(alltime.locator('tbody tr')).toHaveCount(10)
  await expect(
    alltime.getByRole('cell', { name: 'Player', exact: true }),
  ).toBeVisible()
  await expect(alltime).toContainText('Player (you): #37 of 100')
  await expect(
    page.getByRole('region', { name: 'Leaderboard name', exact: true }),
  ).toHaveCount(0)
  await expect(
    page.getByRole('button', { name: /leaderboard name/ }),
  ).toHaveCount(0)
  dailyFails = false
  await daily.getByRole('button', { name: 'Retry Daily board' }).click()
  await expect(daily.locator('tbody tr')).toHaveCount(10)
  await expect(
    daily.getByRole('row', { name: 'Your ranking', exact: true }),
  ).toHaveClass('jev-own-row')
  await expect(daily).not.toContainText('You: #1')
  await daily
    .getByRole('button', { name: 'Drawings', exact: true })
    .first()
    .click()
  await expect(daily).toContainText('Finish this Daily to see the drawings')
})

test('all 100 real labels and taught names have explicit drawing instructions', async () => {
  expect(deck.labels).toHaveLength(100)
  expect(Object.keys(DRAW_ARTICLE_OVERRIDES).sort()).toEqual([
    'grapes',
    'ice cream',
    'pants',
    'rollerskates',
    'scissors',
    'stairs',
  ])
  for (const { label } of deck.labels) {
    const article =
      DRAW_ARTICLE_OVERRIDES[label] ?? (/^[aeiou]/i.test(label) ? 'an' : 'a')
    expect(drawPrompt(label)).toBe(
      `Draw ${article ? article + ' ' : ''}${label}`,
    )
    expect(drawPrompt(label, true)).toBe(`Draw “${label}”`)
  }
  for (const [label, expected] of [
    ['apple', 'Draw an apple'],
    ['see saw', 'Draw a see saw'],
    ['the moon', 'Draw the moon'],
    ['rollerskates', 'Draw rollerskates'],
    ['stairs', 'Draw stairs'],
  ])
    expect(drawPrompt(label)).toBe(expected)
  for (const name of ['zibloop', 'Zibloop', 'the blobs', 'a thing'])
    expect(drawPrompt(name, true)).toBe(`Draw “${name}”`)
})


test('leaving a countdown cannot reveal a word or start a server clock', async ({
  page,
}) => {
  await open(page)
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(page.getByTestId('round-countdown')).toHaveText('3')
  await page.getByRole('button', { name: 'Back to start', exact: true }).click()
  await page.waitForTimeout(3300)
  expect(await calls(page, '/round/start')).toHaveLength(0)
  await expect(
    page.getByRole('button', { name: 'Play', exact: true }),
  ).toBeVisible()
})


test('open player ID notice leaves a visible gap below its summary', async ({
  page,
}, info) => {
  await open(page, '/leaderboard')
  const details = page.locator('.jev-player-id')
  await details.locator('summary').click()
  const gap = await details.evaluate((el) => {
    const bounds = (node: Element) => {
      const range = document.createRange()
      range.selectNodeContents(node)
      return range.getBoundingClientRect()
    }
    return (
      bounds(el.querySelector('p')!).top -
      bounds(el.querySelector('summary')!).bottom
    )
  })
  expect(gap).toBeGreaterThanOrEqual(8)
  await mkdir(SHOTS, { recursive: true })
  const footerBox = (await page.locator('footer').boundingBox())!
  await page.screenshot({
    animations: 'disabled',
    fullPage: true,
    clip: {
      x: 0,
      y: footerBox.y + (await page.evaluate(() => scrollY)),
      width: page.viewportSize()!.width,
      height: footerBox.height + 16,
    },
    path: `${SHOTS}/footer-open-${info.project.use.viewport!.width}.png`,
  })
  await open(page, '?teach=mock-lesson')
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await waitForRound(page)
  const checkGap = async (selector: string) => {
    const detail = page.locator(selector)
    if (!(await detail.evaluate((el) => (el as HTMLDetailsElement).open)))
      await detail.locator(':scope > summary').click()
    const gap = await detail.evaluate((el) => {
      const summary = el.querySelector(':scope > summary')!
      const content = summary.nextElementSibling!
      const range = document.createRange()
      range.selectNodeContents(summary)
      const bottom = range.getBoundingClientRect().bottom
      const first = content.querySelector('p, li') || content
      if (first.tagName === 'IMG')
        return first.getBoundingClientRect().top - bottom
      range.selectNodeContents(first)
      return range.getBoundingClientRect().top - bottom
    })
    expect(gap, selector).toBeGreaterThanOrEqual(8)
  }
  await checkGap('.jev-round details.jev-hood')
  await checkGap('.jev-round details details')
  await page.getByTestId('drawing-canvas').scrollIntoViewIfNeeded()
  await finish(page, 1)
  await checkGap('[aria-label="Game results"] > details.jev-hood')
  // The saved drawing card is the other expandable section on this screen.
  const detailsWithCard = page
    .locator('details')
    .filter({ has: page.locator('summary', { hasText: 'Your doodle card' }) })
  await expect(detailsWithCard.locator('img')).toBeAttached({
    timeout: 15000,
  })
  if (
    !(await detailsWithCard.evaluate((el) => (el as HTMLDetailsElement).open))
  )
    await detailsWithCard.locator('summary').click()
  const cardGap = await detailsWithCard.evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el.querySelector('summary')!)
    return (
      el.querySelector('img')!.getBoundingClientRect().top -
      range.getBoundingClientRect().bottom
    )
  })
  expect(cardGap).toBeGreaterThanOrEqual(8)
})
