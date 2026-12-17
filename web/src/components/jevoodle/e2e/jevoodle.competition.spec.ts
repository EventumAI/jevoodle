import { waitForRound } from './round-flow'
import { standaloneHost } from './host-page'
import { test, expect, type Page, type APIRequestContext } from './browser'
import { writeFile, mkdir, readdir, rm, readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import sharp from 'sharp'
const BASE = '/preview/draw'
const SHOTS =
  process.env.JEVOODLE_SCREEN_DIR ||
  '/tmp/jevoodle-public-check'
test.setTimeout(120000)
test.beforeEach(async ({ page, request }) => {
  await request.post('http://localhost:4311/_competition-reset', { data: {} })
  await standaloneHost(page)
})
test.afterEach(async ({ page }) =>
  page.unrouteAll({ behavior: 'ignoreErrors' }),
)
async function open(page: Page, path = BASE) {
  await page.context().addCookies([
    {
      name: 'cookie-consent',
      value: 'denied%3A1',
      url: 'http://localhost:4310',
    },
  ])
  await page.goto(path)
}
async function capture(page: Page, name: string) {
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await page.evaluate(() => {
      document.documentElement.style.scrollBehavior = 'auto'
      document.body.style.scrollBehavior = 'auto'
      window.scrollTo(0, 0)
    })
    await page.waitForTimeout(200)
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.screenshot({
      scale: 'css',
      path: `${SHOTS}/i-${name}-${width}.png`,
    })
  }
}
async function draw(page: Page) {
  const canvas = page.getByTestId('drawing-canvas')
  await canvas.scrollIntoViewIfNeeded()
  const b = (await canvas.boundingBox())!
  await page.mouse.move(b.x + b.width * 0.2, b.y + b.height * 0.3)
  await page.mouse.down()
  for (let i = 0; i < 42; i++) {
    await page.mouse.move(
      b.x + b.width * (0.2 + i / 70),
      b.y + b.height * (0.4 + Math.sin(i / 4) * 0.2),
    )
    if (i % 8 === 0) await page.waitForTimeout(200)
  }
  await page.mouse.up()
}
async function round(page: Page) {
  await waitForRound(page)
  await expect(page.getByTestId('target-word')).not.toHaveText('Get ready')
  await draw(page)
  await expect(
    page
      .getByTestId('round-countdown')
      .or(page.getByRole('region', { name: 'Game results', exact: true })),
  ).toBeVisible({ timeout: 25000 })
}
test('Daily reveal, round-five labels, scores, name and spoiler-free share', async ({
  page,
}) => {
  const games: Record<string, unknown>[] = []
  page.on('request', (r) => {
    if (r.url().endsWith('/_fixtures') && r.method() === 'POST') {
      const body = r.postDataJSON()
      if (body.game) games.push(body.game)
    }
  })
  await open(page, BASE + '/daily')
  await expect(page.getByRole('heading', { name: 'Jevoodle #1' })).toBeVisible()
  await capture(page, 'daily-before')
  await page.getByRole('button', { name: 'Play today’s Daily' }).click()
  await expect(page.getByTestId('target-word')).toHaveText('Get ready')
  await waitForRound(page)
  await expect(page.getByTestId('target-word')).toHaveText('bicycle')
  await capture(page, 'daily-during')
  await draw(page)
  await expect(page.getByTestId('target-word')).toHaveText('Get ready')
  for (let i = 1; i < 4; i++) await round(page)
  await waitForRound(page)
  await expect(page.getByTestId('target-word')).toHaveText('Tricky star')
  await draw(page)
  const result = page.getByRole('region', { name: 'Competition result' })
  await expect(result).toBeVisible({ timeout: 25000 })
  await expect(result).toContainText('points')
  await expect(result).toContainText('1 day streak')
  expect(games).toHaveLength(1)
  expect(games[0].test).not.toBe(true)
  const boards = page.getByRole('region', {
    name: 'Results leaderboards',
    exact: true,
  })
  await expect(
    boards.getByRole('button', { name: /change your name/ }),
  ).toHaveCount(2)
  await boards
    .getByRole('button', { name: /change your name/ })
    .first()
    .click()
  await page.getByRole('textbox', { name: 'Your name' }).fill('bad')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(boards.getByRole('alert')).toHaveText('STOP BEING SO NAUGHTY!')
  await page.getByRole('textbox', { name: 'Your name' }).fill('Zoë')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(boards.getByRole('textbox')).toHaveCount(0)
  await expect(page.getByRole('row', { name: 'Your ranking' })).toHaveCount(2)
  await expect(
    page.getByRole('row', { name: 'Your ranking' }).first(),
  ).toContainText('Zoë (you)')
  await expect(result).toContainText('Daily rank #37')
  await capture(page, 'daily-after')
  await result
    .getByRole('button', { name: 'Share your result', exact: true })
    .click()
  await expect(
    result.getByRole('button', { name: 'Copy link', exact: true }),
  ).toBeEnabled()
  await expect(result.getByTestId('share-text')).toContainText('Jevoodle #1')
  const text = await result.getByTestId('share-text').innerText()
  expect(text).not.toMatch(/bicycle|Tricky star/)
  const url = text.match(
    /http:\/\/localhost:4310\/preview\/draw\/s\/[\w-]+/,
  )![0]
  await page.goto(url)
  await expect(page.getByTestId('public-share')).toContainText('No spoilers')
  await expect(
    page.getByTestId('public-share').locator('.jev-public-doodle svg'),
  ).toHaveCount(0)
  await open(page, BASE + '/daily')
  await expect(page.getByText('You’ve played today’s Daily.')).toBeVisible()
  await expect(
    page.getByRole('region', { name: 'Daily Jevoodle', exact: true }),
  ).toContainText('Daily rank #37')
  await expect(
    page.getByRole('button', { name: /leaderboard name/ }),
  ).toHaveCount(0)
})
test('leaderboard tabs, pinned own rank, gated drawings and reporting', async ({
  page,
}) => {
  await open(page, BASE + '/leaderboard')
  await expect(
    page.getByRole('cell', { name: 'Maya', exact: true }),
  ).toBeVisible()
  await expect(
    page.getByRole('cell', { name: '8,100', exact: true }),
  ).toBeVisible()
  await capture(page, 'board-daily')
  await page
    .getByRole('button', { name: 'Drawings', exact: true })
    .first()
    .click()
  await expect(
    page.getByText(
      'Finish this Daily to see the drawings, or come back after the day ends.',
    ),
  ).toBeVisible()
  await page
    .getByRole('button', { name: 'Report', exact: true })
    .first()
    .click()
  await expect(
    page.getByRole('cell', { name: 'Sunny Otter', exact: true }),
  ).toBeVisible()
  await expect(page.getByText('Reported. That name is gone.')).toBeVisible()
  await page.getByRole('tab', { name: 'All time', exact: true }).click()
  await expect(page.getByRole('columnheader', { name: 'Solved' })).toBeVisible()
  await expect(
    page.getByRole('cell', { name: '8,100', exact: true }),
  ).toBeVisible()
  await expect(
    page.getByRole('cell', { name: '5 / 5', exact: true }),
  ).toBeVisible()
  await capture(page, 'board-alltime')
})
test('friend challenge hides words, plays, compares and shares', async ({
  page,
}) => {
  await open(page, BASE + '/c/friend____')
  await expect(
    page.getByRole('heading', { name: 'Maya challenges you' }),
  ).toBeVisible()
  await expect(page.locator('.jevoodle')).not.toContainText('bicycle')
  await capture(page, 'challenge-landing')
  await page
    .getByRole('button', { name: 'Accept challenge', exact: true })
    .click()
  for (let i = 0; i < 6; i++) await round(page)
  const result = page.getByRole('region', { name: 'Competition result' })
  await expect(result).toBeVisible({ timeout: 25000 })
  await expect(result.locator('.jev-compare-grid')).toBeVisible()
  await expect(
    result.getByText('1,680 points · 3.2 s', { exact: true }),
  ).toBeVisible()
  await expect(result.locator('.jev-compare-grid')).not.toContainText(
    /\b\d{4} points/,
  )
  await expect(result.getByText('You: #1 of 2', { exact: true })).toBeVisible()
  await expect(
    page.getByRole('button', { name: /change your name/ }),
  ).toHaveCount(3)
  await result.getByRole('button', { name: /change your name/ }).click()
  await page.getByRole('textbox', { name: 'Your name' }).fill('Zoë')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(
    page.getByRole('button', { name: 'Zoë, change your name' }),
  ).toHaveCount(3)
  // The comparison keeps calling you "You".
  for (const name of ['You', 'Maya'])
    await expect(
      result
        .locator('.jev-compare-grid .typ-caption')
        .filter({ hasText: name }),
    ).toHaveCount(6)
  await expect(page.getByRole('row', { name: 'Your ranking' })).toHaveCount(3)
  for (const row of await page
    .getByRole('row', { name: 'Your ranking' })
    .all()) {
    await expect(row).toContainText('Zoë (you)')
    await expect(
      row.getByRole('button', { name: 'Report', exact: true }),
    ).toHaveCount(0)
  }
  await expect(
    page.getByRole('button', { name: /leaderboard name/ }),
  ).toHaveCount(0)
  await capture(page, 'challenge-compare')
  await result
    .getByRole('heading', { name: 'Challenge board', exact: true })
    .scrollIntoViewIfNeeded()
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await result
      .getByRole('heading', { name: 'Challenge board', exact: true })
      .evaluate((el) =>
        el.scrollIntoView({ block: 'start', behavior: 'instant' }),
      )
    await page.waitForTimeout(200)
    await page.screenshot({
      scale: 'css',
      path: `${SHOTS}/i-challenge-board-${width}.png`,
    })
  }
  await result
    .getByRole('button', { name: 'Share your result', exact: true })
    .click()
  await expect(result.getByTestId('share-text')).toContainText(
    'friend challenge',
  )
  await expect(
    result.getByRole('button', { name: 'Copy link', exact: true }),
  ).toBeEnabled()
  const publicUrl = (await result.getByTestId('share-text').innerText()).match(
    /http:\/\/localhost:4310\/preview\/draw\/s\/[\w-]+/,
  )![0]
  const preview = await page.request.get(publicUrl + '/opengraph-image')
  expect(preview.status()).toBe(200)
  const png = await preview.body()
  expect(png.length).toBeLessThan(300000)
  expect((await sharp(png).metadata()).width).toBe(1200)

  await expect(
    result.getByRole('button', { name: 'Challenge Maya back' }),
  ).toBeVisible()
  await expect(
    result.getByRole('button', { name: 'Play the Daily' }),
  ).toBeVisible()
})
test('classic can create an idempotent six-word challenge', async ({
  page,
}) => {
  await open(page)
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  for (let i = 0; i < 6; i++) await round(page)
  await page
    .getByRole('button', { name: 'Challenge a friend: same 6 words' })
    .click()
  const send = page.getByRole('region', { name: 'Send your challenge' })
  await expect(
    send.getByRole('button', { name: 'Copy link', exact: true }),
  ).toBeEnabled()
  await expect(send.getByTestId('challenge-message')).toContainText(
    'Same 6 words. Can you beat me?',
  )
  await expect(
    page.getByRole('button', { name: 'Challenge a friend: same 6 words' }),
  ).toHaveCount(0)
})
for (const variant of ['vertical', 'square', 'webm-square'] as const)
  test(`replay video ${variant} decodes with final frame`, async ({
    page,
    browserName,
  }) => {
    test.skip(
      browserName === 'webkit' &&
        process.env.JEVOODLE_WEBKIT_NO_ENCODER === '1',
      'This frozen WebKit runtime cannot query its encoder',
    )
    await page.addInitScript(() => {
      const drawText = CanvasRenderingContext2D.prototype.fillText
      ;(window as unknown as { replayText: string[] }).replayText = []
      CanvasRenderingContext2D.prototype.fillText = function (
        ...args: Parameters<typeof drawText>
      ) {
        ;(window as unknown as { replayText: string[] }).replayText.push(
          args[0],
        )
        return drawText.apply(this, args)
      }
    })
    const format = variant === 'vertical' ? 'vertical' : 'square'
    if (variant === 'webm-square') {
      test.skip(
        browserName !== 'chromium',
        'Explicit WebM fallback check in Chromium',
      )
      await page.addInitScript(() =>
        Object.defineProperty(window, 'VideoEncoder', { value: undefined }),
      )
    }
    await open(page)
    await page.getByRole('button', { name: 'Play', exact: true }).click()
    await round(page)
    for (let i = 1; i < 6; i++) {
      await waitForRound(page)
      await expect(
        page.getByRole('button', { name: 'Skip', exact: true }),
      ).toBeVisible()
      await page.getByRole('button', { name: 'Skip', exact: true }).click()
      await page
        .getByRole('button', {
          name: i === 5 ? 'See results' : 'Next round',
          exact: true,
        })
        .click()
    }
    const replay = page
      .getByTestId('round-result')
      .first()
      .locator('.jev-video')
    test.skip(
      !(await replay
        .getByRole('button', { name: 'Replay video', exact: true })
        .isVisible()),
      'No supported browser encoder',
    )
    await replay
      .getByRole('button', { name: 'Replay video', exact: true })
      .click()
    await replay.getByRole('combobox').selectOption(format)
    const renderStarted = Date.now()
    await replay.getByRole('button', { name: 'Make replay video' }).click()
    await expect(replay.locator('video')).toBeVisible({ timeout: 40000 })
    const renderMs = Date.now() - renderStarted
    await expect
      .poll(() =>
        replay.locator('video').evaluate((v: HTMLVideoElement) => v.readyState),
      )
      .toBeGreaterThanOrEqual(2)
    expect(
      await replay
        .locator('video')
        .evaluate((v: HTMLVideoElement) => v.error?.message || null),
    ).toBeNull()
    const pending = page.waitForEvent('download')
    await replay
      .getByRole('button', { name: 'Download video', exact: true })
      .click()
    const dl = await pending
    const dir = '/tmp/jevoodle-public-check/videos'
    await mkdir(dir, { recursive: true })
    const file = `${dir}/${browserName}-${variant}.${dl.suggestedFilename().split('.').at(-1)}`
    await dl.saveAs(file)
    const painted = await page.evaluate(
      () => (window as unknown as { replayText: string[] }).replayText,
    )
    expect(
      painted.some((text) => /I know! It's a bicycle!/.test(text)),
    ).toBeTruthy()
    expect(painted.some((text) => /\d,\d{3} points/.test(text))).toBeTruthy()
    expect(
      painted.some((text) => /Is it (cat|bicycle)\?/.test(text)),
    ).toBeFalsy()
    const info = JSON.parse(
      execFileSync(
        'ffprobe',
        ['-v', 'quiet', '-show_streams', '-show_format', '-of', 'json', file],
        { encoding: 'utf8' },
      ),
    )
    expect(info.streams).toHaveLength(1)
    expect(info.streams[0].codec_type).toBe('video')
    expect(info.streams[0].width).toBe(1080)
    expect(info.streams[0].height).toBe(format === 'vertical' ? 1920 : 1080)
    expect(Number(info.format.size)).toBeLessThan(4 * 1024 * 1024)
    execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'null', '-'])
    await Promise.all(
      (await readdir(dir))
        .filter(
          (f) =>
            f.startsWith(`${browserName}-${variant}-`) && f.endsWith('.png'),
        )
        .map((f) => rm(`${dir}/${f}`)),
    )
    const frames = `${dir}/${browserName}-${variant}-%02d.png`
    execFileSync('ffmpeg', [
      '-y',
      '-v',
      'error',
      '-i',
      file,
      '-vf',
      'fps=1,scale=270:-1',
      '-frames:v',
      '9',
      frames,
    ])
    const packets = JSON.parse(
      execFileSync(
        'ffprobe',
        [
          '-v',
          'quiet',
          '-select_streams',
          'v:0',
          '-show_packets',
          '-show_entries',
          'packet=pts_time,duration_time',
          '-of',
          'json',
          file,
        ],
        { encoding: 'utf8' },
      ),
    ).packets
    const last = packets.at(-1)
    const duration = Number(
      info.format.duration ||
        Number(last.pts_time) + Number(last.duration_time || 1 / 24),
    )
    expect(duration).toBeGreaterThan(2.3)
    expect(duration).toBeLessThan(8.2)
    expect(renderMs).toBeLessThan(duration * 1000)
    // Decode inside the 1.5-second result hold. A playable file that stops
    // before the coral win bubble is incomplete, even if metadata is correct.
    const finalFrame = execFileSync('ffmpeg', [
      '-v',
      'error',
      '-i',
      file,
      '-ss',
      String(duration - 1.3),
      '-frames:v',
      '1',
      '-f',
      'image2pipe',
      '-vcodec',
      'png',
      '-',
    ])
    const crop = await sharp(finalFrame)
      .extract({
        left: 990,
        top: format === 'vertical' ? 1290 : 775,
        width: 10,
        height: 10,
      })
      .toBuffer()
    const pixel = await sharp(crop).stats()
    expect(pixel.channels[0].mean).toBeGreaterThan(220)
    expect(pixel.channels[1].mean).toBeLessThan(130)
    expect(pixel.channels[2].mean).toBeLessThan(130)

    await writeFile(
      `${dir}/${browserName}-${variant}.json`,
      JSON.stringify({ duration, renderMs, ...info.format }),
    )
    if (browserName === 'chromium') {
      const images = await import('node:fs/promises').then((fs) =>
        fs.readdir(dir),
      )
      const strips = images
        .filter(
          (f) =>
            f.startsWith(`${browserName}-${variant}-`) && f.endsWith('.png'),
        )
        .sort()
      const input = await Promise.all(
        strips.map(async (f) => ({
          input: await sharp(`${dir}/${f}`)
            .resize(135, format === 'vertical' ? 240 : 135)
            .png()
            .toBuffer(),
          left: 0,
          top: 0,
        })),
      )
      await sharp({
        create: {
          width: 135 * input.length,
          height: format === 'vertical' ? 240 : 135,
          channels: 3,
          background: '#f0f3f7',
        },
      })
        .composite(input.map((v, i) => ({ ...v, left: i * 135 })))
        .png()
        .toFile(`${SHOTS}/i-video-${variant}-strip.png`)
    }
  })

test('reveal retries stay bounded and never expose a word before the countdown ends', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.assign(window, { revealCalls: [] })
    window.addEventListener('jevoodle:mock', (e) => {
      const d = (e as CustomEvent).detail
      if (d.path === '/round/start' || d.path === '/game')
        (window as unknown as { revealCalls: unknown[] }).revealCalls.push(d)
    })
  })
  await open(page, BASE + '?mock_reveal_retry=1')
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(page.getByTestId('target-word')).toHaveText('Get ready')
  expect(
    await page.evaluate(
      () =>
        (
          window as unknown as {
            revealCalls: { path: string; body: { reveal?: string } }[]
          }
        ).revealCalls.filter((r) => r.path === '/round/start').length,
    ),
  ).toBe(0)
  await expect(
    page.getByRole('button', { name: 'Retry connection', exact: true }),
  ).toBeVisible({ timeout: 15000 })
  await expect(page.getByTestId('target-word')).toHaveText('Get ready')
  await page
    .getByRole('button', { name: 'Retry connection', exact: true })
    .click()
  expect(
    await page.evaluate(
      () =>
        (
          window as unknown as { revealCalls: { path: string }[] }
        ).revealCalls.filter((call) => call.path === '/round/start').length,
    ),
  ).toBe(4)
  await expect(page.getByTestId('target-word')).toHaveText('bicycle')
  const calls = await page.evaluate(
    () =>
      (
        window as unknown as {
          revealCalls: { path: string; body: { reveal?: string } }[]
        }
      ).revealCalls,
  )
  expect(calls.filter((r) => r.path === '/round/start')).toHaveLength(4)
  expect(calls.find((r) => r.path === '/game')?.body.reveal).toBe('round')
})
test('name changes accept Unicode, reject bad names and enforce three changes', async ({
  page,
  request,
}) => {
  await seedNamedPlayer(page, request)
  await open(page, BASE + '/leaderboard')
  await page.getByRole('button', { name: /change your name/ }).click()
  const field = page.getByRole('textbox', { name: 'Your name' })
  await field.fill('!!')
  await field.press('Enter')
  await expect(
    page.locator('.jev-player-editor').getByRole('alert'),
  ).toContainText('2 to 20')
  for (const name of ['Zoë', '李 明', "O'Neil"]) {
    await field.fill(name)
    await field.press('Enter')
    await page
      .getByRole('button', { name: `${name}, change your name` })
      .click()
  }
  await field.fill('Fourth')
  await field.press('Enter')
  await expect(
    page.locator('.jev-player-editor').getByRole('alert'),
  ).toHaveText('You can change your name three times a day.')
  await expect(field).toHaveValue('Fourth')
  await expect(field).toBeFocused()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(
    page.getByRole('button', { name: "O'Neil, change your name" }),
  ).toBeFocused()
})
test('a finished Daily unlocks safe entry drawings', async ({ page }) => {
  await open(page, BASE + '/daily')
  await page.getByRole('button', { name: 'Play today’s Daily' }).click()
  for (let i = 0; i < 5; i++) await round(page)
  const result = page.getByRole('region', {
    name: 'Today’s leaderboard',
    exact: true,
  })
  await result
    .getByRole('button', { name: 'Drawings', exact: true })
    .first()
    .click()
  await expect(result.locator('.jev-results-grid svg')).toHaveCount(5)
  await expect(result.getByRole('row', { name: 'Your ranking' })).toBeVisible()
})
test('no video option when neither encoder exists', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'VideoEncoder', { value: undefined })
    Object.defineProperty(window, 'MediaRecorder', { value: undefined })
  })
  await open(page)
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await round(page)
  for (let i = 1; i < 6; i++) {
    await waitForRound(page)
    await page.getByRole('button', { name: 'Skip', exact: true }).click()
    await page
      .getByRole('button', {
        name: i === 5 ? 'See results' : 'Next round',
        exact: true,
      })
      .click()
  }
  await expect(
    page.getByRole('button', { name: 'Replay video', exact: true }),
  ).toHaveCount(0)
})

test('past Daily share uses server time and releases its safe drawings', async ({
  page,
}) => {
  await open(page, BASE + '/s/dailypast_')
  await expect(
    page.getByTestId('public-share').locator('.jev-public-doodle svg'),
  ).toHaveCount(1)
  await expect(page.getByTestId('public-share')).toContainText('3.2 s')
  await expect(page.getByTestId('public-share')).not.toContainText(
    'No spoilers',
  )
})

test('zero-point Daily wins explain the paste check', async ({ page }) => {
  await open(page, BASE + '/daily?mock_paste=1')
  await page.getByRole('button', { name: 'Play today’s Daily' }).click()
  for (let i = 0; i < 5; i++) await round(page)
  await expect(
    page.getByRole('region', { name: 'Competition result' }),
  ).toContainText('0 points')
  await expect(page.getByTestId('round-result').first()).toContainText(
    'too fast to be drawn',
  )
})

test('standalone home keeps its marks and demo with one primary Play entry', async ({
  page,
}) => {
  await open(page)
  await expect(page.getByRole('link', { name: 'Book a call' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Eventum home' })).toBeVisible()
  const typesafe = page.getByRole('link', { name: /^TypeSafe website/ })
  await expect(typesafe.locator('img')).toBeVisible()
  await expect(typesafe).toHaveAttribute('href', 'https://typesafe.ai')
  await expect(typesafe).toHaveAttribute('target', '_blank')
  await page.setViewportSize({ width: 390, height: 844 })
  const play = (await page
    .getByRole('button', { name: 'Play', exact: true })
    .boundingBox())!
  const daily = (await page
    .getByRole('button', { name: 'Daily', exact: true })
    .boundingBox())!
  expect(play.width).toBeGreaterThan(daily.width)
  for (const name of ['Play', 'Daily', 'Challenge a friend'])
    await expect(page.getByRole('button', { name, exact: true })).toBeVisible()
  await expect(page.locator('.jev-demo svg path').first()).toBeVisible({
    timeout: 10000,
  })
  await page.waitForTimeout(2200)
  await capture(page, 'home')
})

for (const agent of ['Twitterbot/1.0', 'facebookexternalhit/1.1'])
  test(`Jevoodle metadata and icons: ${agent}`, async ({ request }) => {
    const headers = { host: 'www.jevoodle.com', 'user-agent': agent }
    for (const pathname of [
      '/',
      '/daily',
      '/leaderboard',
      '/s/doodle____',
      '/c/friend____',
      '/s/zzzzzzzzzz',
      '/c/zzzzzzzzzz',
    ]) {
      const response = await request.get(pathname, { headers, maxRedirects: 0 })
      expect(response.status()).toBe(pathname.includes('zzzz') ? 404 : 200)
      const html = await response.text()
      const tags = (html.match(/<(?:meta|link)\b[^>]*>/g) || []).join('\n')
      expect(tags).not.toMatch(
        /Senior AI|embedded talent|Eventum\.ai|www\.eventum\.ai\/(?:opengraph|twitter)-image/,
      )
      expect(tags).toContain('property="og:site_name" content="Jevoodle"')
      expect(tags).toContain('name="description"')
      for (const key of ['property="og:image"', 'name="twitter:image"']) {
        const tag = (html.match(/<meta\b[^>]*>/g) || []).find((t) =>
          t.includes(key),
        )!
        expect(tag).toBeTruthy()
        const source = tag.match(/content="([^"]+)"/)![1].replace(/&amp;/g, '&')
        const url = new URL(source)
        const image = await request.get(
          url.pathname.replace(BASE, '') + url.search,
          { headers },
        )
        expect(image.status()).toBe(200)
        expect(await sharp(await image.body()).metadata()).toMatchObject({
          width: 1200,
          height: 630,
        })
        if (pathname === '/daily') {
          expect(source).toContain('/daily/opengraph-image?day=2026-12-11')
          expect(image.headers()['cache-control']).toMatch(
            /s-maxage=(?:[0-9]|[1-2][0-9]{1,2}|300)(?:$|,)/,
          )
        }
      }
    }
    const manifest = await request.get('/manifest.webmanifest', {
      headers,
      maxRedirects: 0,
    })
    expect(manifest.status()).toBe(200)
    expect((await manifest.json()).name).toBe('Jevoodle')
    for (const pathname of ['/favicon.ico', '/icon.png', '/apple-icon.png']) {
      const response = await request.get(pathname, { headers, maxRedirects: 0 })
      expect(response.status()).toBe(200)
      const pixels = await sharp(await response.body()).stats()
      expect(pixels.channels[0].mean).toBeGreaterThan(pixels.channels[1].mean)
    }
    for (const host of ['www.jevoodle.com', 'jevoodle.com', 'www.eventum.ai']) {
      const beacon = await request.post('/_vercel/insights/view', {
        headers: { host },
        data: {},
        maxRedirects: 0,
      })
      expect(beacon.status()).not.toBe(308)
      expect(beacon.headers().location).toBeUndefined()
    }
  })

test('articles cover all 100 deck labels and taught names', async () => {
  const { named, guessSpeech } = await import('../sharing')
  const fixture = JSON.parse(
    await readFile(
      'src/components/jevoodle/e2e/fixtures/deck-copy.json',
      'utf8',
    ),
  ) as { labels: { label: string; phrase: string; plural: boolean }[] }
  expect(fixture.labels).toHaveLength(100)
  for (const { label, phrase, plural } of fixture.labels) {
    expect(named(label), label).toBe(phrase)
    expect(guessSpeech(label), label).toBe(
      `${plural ? 'Are they' : 'Is it'} ${phrase}?`,
    )
    expect(guessSpeech(label, true), label).toBe(
      `I know! ${plural ? "They're" : "It's"} ${phrase}!`,
    )
  }
  for (const [name, phrase] of [
    ['zibloop', 'a zibloop'],
    ['orb', 'an orb'],
    ['unicorn', 'a unicorn'],
    ['hourglass', 'an hourglass'],
    ['zibloops', 'zibloops'],
    ['Eventum', 'Eventum'],
    ['Maya', 'Maya'],
    ['Élodie', 'Élodie'],
  ])
    expect(named(name), name).toBe(phrase)
})

test('Daily preview caching stops at Chicago midnight including DST', async () => {
  const { dailyPreviewAge } = await import('../preview-time')
  for (const reset of [
    '2026-12-12T00:00:00-06:00',
    '2026-07-12T00:00:00-05:00',
  ]) {
    const midnight = Date.parse(reset)
    expect(dailyPreviewAge(reset, midnight - 600000)).toBe(300)
    expect(dailyPreviewAge(reset, midnight - 1500)).toBe(1)
    expect(dailyPreviewAge(reset, midnight)).toBe(0)
  }
})

test('zero streak stays hidden and unnamed friend headings start with capitals', async ({
  page,
}) => {
  await page.route('**/v1/daily?*', (route) =>
    route.fulfill({
      json: {
        day: '2026-12-11',
        number: 1,
        words: 5,
        resets_at: '2026-12-12T06:00:00Z',
        played: true,
        streak: 0,
        result: {
          rounds: [],
          score: 0,
          solved: 0,
          rank: null,
          finished: false,
        },
      },
    }),
  )
  await open(page, BASE + '/daily')
  await expect(page.getByText('You’ve played today’s Daily.')).toBeVisible()
  await expect(
    page.getByRole('region', { name: 'Daily Jevoodle', exact: true }),
  ).not.toContainText('day streak')
  await capture(page, 'daily-zero-streak')
  const friendStrokes = await Promise.all(
    ['bicycle', 'cat'].map(
      async (word) =>
        JSON.parse(await readFile(`public/jevoodle/beat/${word}.json`, 'utf8'))
          .drawings[0].strokes,
    ),
  )
  await page.route('**/v1/challenge/friend____?*', async (route) => {
    const response = await route.fetch()
    const data = await response.json()
    await route.fulfill({
      json: {
        ...data,
        creator: null,
        score: 12000,
        played: true,
        compare: ['bicycle', 'cat'].map((word, i) => ({
          word,
          creator: {
            outcome: 'won',
            score: 2000,
            server_ms: 1,
            strokes: friendStrokes[i],
          },
          you: { outcome: 'timeout', score: 0, server_ms: 20000, strokes: [] },
        })),
      },
    })
  })
  await open(page, BASE + '/c/friend____')
  await expect(
    page.getByText('Your friend wins this word').first(),
  ).toBeVisible()
  await page
    .getByRole('button', { name: 'Play for practice', exact: true })
    .click()
  for (let i = 0; i < 6; i++) await round(page)
  const result = page.getByRole('region', { name: 'Competition result' })
  await expect(
    result.getByRole('heading', { name: /^Your friend wins by/ }),
  ).toBeVisible()
  await expect(
    result.getByText('Your friend wins this word').first(),
  ).toBeVisible()
  await capture(page, 'challenge-compare-unnamed')
})

test('both leaderboard tabs highlight your named and unnamed row and restrict row actions', async ({
  page,
}, info) => {
  let ownName: string | null = null
  await page.route('**/__mock/v1/leaderboard/*?*', async (route) => {
    const response = await route.fetch()
    const board = await response.json()
    const you = {
      rank: 4,
      player_hash: 'own',
      name: ownName,
      named: !!ownName,
      score: 5000,
      solved: 4,
      words: 6,
      mode: 'classic',
      entry_id: null,
    }
    await route.fulfill({
      json: { ...board, players: 4, entries: [...board.entries, you], you },
    })
  })
  await open(page, BASE + '/leaderboard')
  await mkdir(SHOTS, { recursive: true })
  for (const period of ['Today', 'All time']) {
    await page.getByRole('tab', { name: period, exact: true }).click()
    const own = page.getByRole('row', { name: 'Your ranking', exact: true })
    await expect(own).toHaveClass('jev-own-row')
    await expect(
      own.getByRole('button', {
        name: 'Player, change your name',
        exact: true,
      }),
    ).toBeVisible()
    await expect(own.getByRole('button')).toHaveCount(1)
    const anonymous = page.getByRole('row').filter({
      has: page.getByRole('cell', { name: 'Cosmic Koala', exact: true }),
    })
    await expect(anonymous).toHaveCount(1)
    await expect(anonymous.getByRole('button')).toHaveCount(0)
    await expect(
      page.getByRole('cell', { name: '5 / 5', exact: true }),
    ).toBeVisible()
    await expect(
      page.getByRole('columnheader', { name: 'Days / streak' }),
    ).toHaveCount(0)
    await page.mouse.move(0, 0)
    await page.screenshot({
      animations: 'disabled',
      path: `${SHOTS}/leaderboard-${period === 'Today' ? 'today' : 'alltime'}-${info.project.use.viewport!.width}.png`,
      fullPage: true,
    })
  }
  ownName = 'Maya'
  await page.getByRole('tab', { name: 'Today', exact: true }).click()
  await expect(page.getByRole('row', { name: 'Your ranking' })).toContainText(
    'Maya (you)',
  )
  await expect(
    page.getByRole('row', { name: 'Your ranking' }).getByRole('button'),
  ).toHaveCount(1)
})

test('empty boards have one invitation and no table, with singular and plural player counts', async ({
  page,
}, info) => {
  let players = 0
  await page.route('**/__mock/v1/leaderboard/*?*', (route) =>
    route.fulfill({
      json: {
        players,
        entries: Array.from({ length: players }, (_, i) => ({
          rank: i + 1,
          player_hash: `other-${i}`,
          name: null,
          score: 1000 - i,
          solved: 1,
          words: 6,
          mode: 'classic',
          entry_id: null,
        })),
        you: null,
      },
    }),
  )
  await open(page, BASE + '/leaderboard')
  await mkdir(SHOTS, { recursive: true })
  for (const count of [0, 1, 12]) {
    players = count
    for (const period of ['All time', 'Today']) {
      await page.getByRole('tab', { name: period, exact: true }).click()
      const prefix = count
        ? `${count} player${count === 1 ? '' : 's'} ${period === 'Today' ? 'today' : 'so far'}.`
        : period === 'Today'
          ? 'Nobody yet today.'
          : 'Nobody yet.'
      await expect(
        page.getByText(
          `${prefix} Get Jev to guess one word and you’re on the board.`,
          { exact: true },
        ),
      ).toBeVisible()
      await expect(page.getByRole('table')).toHaveCount(count ? 1 : 0)
      await expect(
        page.getByText(/No named players|Your first result will appear/),
      ).toHaveCount(0)
      if (!count)
        await page.screenshot({
          animations: 'disabled',
          path: `${SHOTS}/empty-${period === 'Today' ? 'today' : 'alltime'}-${info.project.use.viewport!.width}.png`,
          fullPage: true,
        })
    }
  }
})

test('mock boards count points immediately, keep the best game and exclude practice, taught and test games', async ({
  request,
}) => {
  const client = crypto.randomUUID()
  const add = async (mode: string, score: number, extra = {}) => {
    const id = crypto.randomUUID()
    await request.post('http://localhost:4311/_fixtures', {
      data: { id, game: { client_id: client, mode, ...extra } },
    })
    if (score)
      await request.post('http://localhost:4311/_fixtures', {
        data: {
          id: crypto.randomUUID(),
          game_id: id,
          round: { score, outcome: 'won' },
        },
      })
  }
  const check = async (mode: string | null, points = 0) => {
    for (const kind of ['daily', 'alltime']) {
      const board = await (
        await request.get(
          `http://localhost:4311/v1/leaderboard/${kind}?client_id=${client}`,
        )
      ).json()
      if (mode) {
        expect(board.you).toMatchObject({
          mode,
          score: points,
          name: 'Electric Badger',
          named: false,
          solved: 1,
          words: mode === 'daily' ? 5 : 6,
          entry_id: mode === 'daily' ? 'entry-you' : null,
        })
        expect(
          board.entries.filter(
            (e: { player_hash: string }) =>
              e.player_hash === board.you.player_hash,
          ),
        ).toHaveLength(1)
      } else expect(board.you).toBeNull()
    }
  }
  await add('classic', 0)
  await check(null)
  await add('classic', 100)
  await check('classic', 100)
  await add('daily', 200)
  await check('daily', 200)
  await add('duel', 300, { challenge_id: 'friend____' })
  await check('duel', 300)
  await add('duel', 900, { challenge_id: 'friend____' })
  await add('teach', 900, { teach_id: 'lesson' })
  await add('challenge', 900, { teach_id: 'lesson' })
  await add('classic', 900, { test: true })
  await check('duel', 300)
})

// Seed a finished local Daily so both result boards use the HTTP mock's player.
async function seedNamedPlayer(page: Page, request: APIRequestContext) {
  const client = crypto.randomUUID()
  await page.addInitScript(
    (id) => localStorage.setItem('jevoodle.client_id', id),
    client,
  )
  const id = crypto.randomUUID()
  await request.post('http://localhost:4311/_fixtures', {
    data: { id, game: { client_id: client, mode: 'daily' } },
  })
  for (let i = 0; i < 5; i++)
    await request.post('http://localhost:4311/_fixtures', {
      data: {
        id: crypto.randomUUID(),
        game_id: id,
        round: {
          word: 'cat',
          score: 1200,
          outcome: 'won',
          server_ms: 2000,
          strokes: [
            { x: [100, 500, 200], y: [100, 500, 300], t: [0, 100, 200] },
          ],
        },
      },
    })
  return client
}
const editable = (page: Page, name = 'Electric Badger') =>
  page.getByRole('button', { name: `${name}, change your name`, exact: true })
const nameField = (page: Page) =>
  page.getByRole('textbox', { name: 'Your name', exact: true })

test('inline names update both result boards with Enter, no reload or loading flash, and survive reload', async ({
  page,
  request,
}) => {
  await seedNamedPlayer(page, request)
  await open(page, BASE + '/daily')
  await expect(editable(page)).toHaveCount(2)
  let nameRequests = 0,
    boardRequests = 0
  page.on('request', (r) => {
    if (r.url().endsWith('/player/name')) nameRequests++
    if (r.url().includes('/leaderboard/')) boardRequests++
  })
  const first = editable(page).first()
  await first.click()
  await expect(nameField(page)).toBeFocused()
  expect(
    await nameField(page).evaluate((el: HTMLInputElement) => [
      el.selectionStart,
      el.selectionEnd,
    ]),
  ).toEqual([0, 15])
  await page.evaluate(() => {
    Object.assign(window, { nameLoadingFlash: false })
    new MutationObserver((changes) => {
      if (
        changes.some((c) =>
          [...c.addedNodes].some((n) =>
            n.textContent?.includes('Loading the board…'),
          ),
        )
      )
        Object.assign(window, { nameLoadingFlash: true })
    }).observe(document.body, { subtree: true, childList: true })
  })
  await nameField(page).fill('  Happy Badger  ')
  await nameField(page).press('Enter')
  await expect(editable(page, 'Happy Badger')).toHaveCount(2)
  await expect(editable(page, 'Happy Badger').first()).toBeFocused()
  await expect(
    page.getByRole('status').filter({ hasText: 'Name saved.' }),
  ).toHaveCount(1)
  expect(nameRequests).toBe(1)
  expect(boardRequests).toBe(0)
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { nameLoadingFlash: boolean }).nameLoadingFlash,
    ),
  ).toBe(false)
  await page.reload()
  await expect(editable(page, 'Happy Badger')).toHaveCount(2)
})

test('keyboard editing selects text; Escape, Cancel and unchanged Save restore focus without requests', async ({
  page,
  request,
}) => {
  await seedNamedPlayer(page, request)
  await open(page, BASE + '/daily')
  let saves = 0
  page.on('request', (r) => {
    if (r.url().endsWith('/player/name')) saves++
  })
  // Reach the first name with only keyboard navigation.
  await expect(editable(page).first()).toBeVisible()
  for (
    let i = 0;
    i < 60 &&
    !(await editable(page)
      .first()
      .evaluate((e) => e === document.activeElement));
    i++
  )
    await page.keyboard.press('Tab')
  await expect(editable(page).first()).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(nameField(page)).toBeFocused()
  await page.keyboard.type('New name')
  await page.keyboard.press('Escape')
  await expect(editable(page).first()).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(nameField(page)).toHaveValue('Electric Badger')
  await page.keyboard.type('Temporary')
  await page.keyboard.press('Tab')
  await expect(
    page.getByRole('button', { name: 'Save', exact: true }),
  ).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(
    page.getByRole('button', { name: 'Cancel', exact: true }),
  ).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(editable(page).first()).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.type(' Electric Badger ')
  await page.keyboard.press('Enter')
  await expect(editable(page).first()).toBeFocused()
  expect(saves).toBe(0)
  await page.keyboard.press('Enter')
  await nameField(page).fill(' x ')
  await expect(
    page.getByRole('button', { name: 'Save', exact: true }),
  ).toBeDisabled()
})

test('opening another board closes the first editor and discards its unsaved text', async ({
  page,
  request,
}) => {
  await seedNamedPlayer(page, request)
  await open(page, BASE + '/daily')
  const today = page.getByRole('region', {
    name: 'Today’s leaderboard',
    exact: true,
  })
  const alltime = page.getByRole('region', {
    name: 'All-time leaderboard',
    exact: true,
  })
  await today.getByRole('button', { name: /change your name/ }).click()
  await nameField(page).fill('Discard me')
  await alltime.getByRole('button', { name: /change your name/ }).click()
  await expect(today.getByRole('textbox')).toHaveCount(0)
  await expect(alltime.getByRole('textbox')).toHaveValue('Electric Badger')
  await expect(nameField(page)).toBeFocused()
  await expect(page.getByRole('textbox')).toHaveCount(1)
})

for (const [name, message] of [
  ['bad', 'STOP BEING SO NAUGHTY!'],
  ['hmm', "Jev isn't sure about that name. Try another."],
  ['x.com', 'No links, phone numbers or adverts, please.'],
  [
    '!!',
    'Use 2 to 20 letters, digits, spaces, hyphens, underscores, apostrophes or periods.',
  ],
])
  test(`name rejection keeps text and focus: ${name}`, async ({
    page,
    request,
  }) => {
    await seedNamedPlayer(page, request)
    await open(page, BASE + '/leaderboard')
    await editable(page).click()
    await nameField(page).fill(name)
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(
      page.locator('.jev-player-editor').getByRole('alert'),
    ).toHaveText(message)
    await expect(nameField(page)).toHaveValue(name)
    await expect(nameField(page)).toBeFocused()
    if (name === 'bad')
      await expect(
        page.locator('.jev-player-editor').getByRole('alert'),
      ).toHaveClass(/typ-h6/)
    await nameField(page).press('a')
    await expect(
      page.locator('.jev-player-editor').getByRole('alert'),
    ).toHaveCount(0)
  })

for (const [status, message] of [
  [429, 'Jev is resting. Try again soon.'],
  [503, 'Jev is busy. Try again soon.'],
  [503, undefined],
] as const)
  test(`name service failure ${status} ${message ?? 'without message'} keeps the edit`, async ({
    page,
    request,
  }) => {
    await seedNamedPlayer(page, request)
    await page.route('**/v1/player/name', (route) =>
      route.fulfill({ status, json: { error: 'busy', message } }),
    )
    await open(page, BASE + '/leaderboard')
    await editable(page).click()
    await nameField(page).fill('Keep this')
    await nameField(page).press('Enter')
    await expect(
      page.locator('.jev-player-editor').getByRole('alert'),
    ).toHaveText(message ?? 'That didn’t save. Try again.')
    await expect(nameField(page)).toHaveValue('Keep this')
    await expect(nameField(page)).toBeFocused()
  })

test('double Enter and double click send one name request while controls stay locked', async ({
  page,
  request,
}) => {
  await seedNamedPlayer(page, request)
  await open(page, BASE + '/daily')
  for (const method of ['Enter', 'click']) {
    let count = 0
    let release!: () => void
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.route('**/v1/player/name', async (route) => {
      count++
      await pending
      await route.continue()
    })
    await page
      .getByRole('button', { name: /change your name/ })
      .first()
      .click()
    await nameField(page).fill(`Happy ${method}`)
    if (method === 'Enter') {
      await nameField(page).press('Enter')
      await nameField(page).press('Enter')
    } else {
      await page
        .getByRole('button', { name: 'Save', exact: true })
        .evaluate((button: HTMLButtonElement) => {
          button.click()
          button.click()
        })
    }
    await expect(
      page.getByRole('button', { name: 'Checking…', exact: true }),
    ).toBeDisabled()
    await expect(
      page.getByRole('button', { name: 'Cancel', exact: true }),
    ).toBeDisabled()
    await expect(nameField(page)).toHaveAttribute('readonly', '')
    await expect.poll(() => count).toBe(1)
    release()
    await expect(editable(page, `Happy ${method}`)).toHaveCount(2)
    await page.unroute('**/v1/player/name')
    expect(count).toBe(1)
  }
})

test('outside rank has the only editable name and saved names override stale board replies', async ({
  page,
  request,
}) => {
  await seedNamedPlayer(page, request)
  await page.route('**/v1/leaderboard/*?*', async (route) => {
    const board = await (await route.fetch()).json()
    await route.fulfill({
      json: {
        ...board,
        players: 300,
        you: { ...board.you, rank: 157, name: 'Electric Badger', named: false },
        entries: board.entries.filter(
          (e: { player_hash: string }) =>
            e.player_hash !== board.you.player_hash,
        ),
      },
    })
  })
  await open(page, BASE + '/leaderboard')
  await expect(page.locator('.jev-your-rank')).toHaveText(
    'Electric Badger (you): #157 of 300',
  )
  await expect(editable(page)).toHaveCount(1)
  await editable(page).click()
  await nameField(page).fill('Bright Badger')
  await nameField(page).press('Enter')
  await expect(editable(page, 'Bright Badger')).toBeVisible()
  await page.getByRole('tab', { name: 'All time', exact: true }).click()
  await expect(editable(page, 'Bright Badger')).toBeVisible()
})

test('Report only appears on other chosen names; old cached names remain safe', async ({
  page,
  request,
}) => {
  await seedNamedPlayer(page, request)
  await page.route('**/v1/leaderboard/*?*', async (route) => {
    const board = await (await route.fetch()).json()
    board.entries.push({
      ...board.entries[0],
      player_hash: 'old',
      name: null,
      named: undefined,
      entry_id: null,
    })
    board.entries.push({
      ...board.entries[0],
      player_hash: 'old-with-name',
      name: 'Cached name',
      named: undefined,
      entry_id: null,
    })
    await route.fulfill({ json: board })
  })
  await open(page, BASE + '/leaderboard')
  const row = (name: string) =>
    page
      .getByRole('row')
      .filter({ has: page.getByRole('cell', { name, exact: true }) })
  await expect(
    row('Maya').getByRole('button', { name: 'Report', exact: true }),
  ).toBeVisible()
  await expect(row('Cosmic Koala').getByRole('button')).toHaveCount(0)
  for (const name of ['Player', 'Cached name']) {
    await expect(row(name)).toHaveCount(1)
    await expect(row(name).getByRole('button')).toHaveCount(0)
  }
  await expect(
    page
      .getByRole('row', { name: 'Your ranking' })
      .getByRole('button', { name: 'Report', exact: true }),
  ).toHaveCount(0)
  await row('Maya').getByRole('button', { name: 'Report', exact: true }).click()
  await expect(page.getByText('Reported. That name is gone.')).toBeVisible()
  await expect(
    row('Sunny Otter').getByRole('button', { name: 'Report', exact: true }),
  ).toHaveCount(0)
})

test('name editor fits 360, 390 and 1440 with 20 characters; capture rest, edit, rejection and full board', async ({
  page,
  request,
}) => {
  await seedNamedPlayer(page, request)
  await mkdir(SHOTS, { recursive: true })
  for (const width of [360, 390, 1440]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 })
    await open(page, BASE + '/daily')
    const boards = page.getByRole('region', {
      name: 'Results leaderboards',
      exact: true,
    })
    await expect(editable(page)).toHaveCount(2)
    const row = page.getByRole('row', { name: 'Your ranking' }).first()
    const restHeight = (await row.boundingBox())!.height
    const button = editable(page).first()
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    if (width !== 360)
      await boards.screenshot({ path: `${SHOTS}/p-results-rest-${width}.png` })
    await button.click()
    await nameField(page).fill('ABCDEFGHIJKLMNOPQRST')
    await expect(row.locator('td[colspan="4"]')).toBeVisible()
    expect(
      await nameField(page).evaluate((el) =>
        parseFloat(getComputedStyle(el).fontSize),
      ),
    ).toBeGreaterThanOrEqual(16)
    // A trimmed field would cut the bottom off g, p and y.
    expect(
      await nameField(page).evaluate((el) =>
        getComputedStyle(el).getPropertyValue('text-box-trim'),
      ),
    ).toBe('none')
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true)
    for (const scroll of await page.locator('.jev-board-scroll').all())
      expect(
        await scroll.evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true)
    if (width !== 360)
      await boards.screenshot({ path: `${SHOTS}/p-results-edit-${width}.png` })
    await nameField(page).fill('bad')
    await nameField(page).press('Enter')
    await expect(
      page.locator('.jev-player-editor').getByRole('alert'),
    ).toHaveText('STOP BEING SO NAUGHTY!')
    if (width !== 360)
      await boards.screenshot({
        path: `${SHOTS}/p-results-rejected-${width}.png`,
      })
    await nameField(page).press('Escape')
    expect((await row.boundingBox())!.height).toBe(restHeight)
    await open(page, BASE + '/leaderboard')
    await expect(editable(page)).toBeVisible()
    if (width !== 360)
      await page
        .locator('.jevoodle')
        .screenshot({ path: `${SHOTS}/p-leaderboard-${width}.png` })
    await editable(page).click()
    await nameField(page).fill('ABCDEFGHIJKLMNOPQRST')
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true)
    expect(
      await page
        .locator('.jev-board-scroll')
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true)
  }
})

test('game and explainer footer describe made-up names exactly', async ({
  page,
}) => {
  const notice =
    'Your best scores appear on the leaderboards under a made-up name. If you change it, everyone can see the new name with your scores and Daily drawings.'
  for (const path of [BASE, BASE + '/jev']) {
    await open(page, path)
    await expect(page.getByText(notice, { exact: false })).toBeVisible()
  }
})
