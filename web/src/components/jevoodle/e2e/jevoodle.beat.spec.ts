import { test, expect, type Page } from './browser'
import { standaloneHost } from './host-page'
import { mkdir, writeFile } from 'node:fs/promises'
import { beatTime, BEAT_BOARD_RULE, type BeatAnswer } from '../beat-api'
import { shareCopy, type PublicShare } from '../sharing'
const MOCK = 'http://localhost:4311'
const SHOTS = process.env.JEVOODLE_SCREEN_DIR || '/tmp/jevoodle-beat'
const words = ['apple', 'bicycle', 'cat', 'fish', 'flower', 'guitar']
test.setTimeout(120000)
test.beforeEach(async ({ page, request }) => {
  await request.post(`${MOCK}/_competition-reset`, { data: {} })
  await standaloneHost(page)
})
async function open(page: Page, scenario = '') {
  await page.goto(
    `/preview/draw?beat=1${scenario ? `&mock_beat=${scenario}` : ''}`,
  )
  await expect(
    page.getByRole('button', { name: 'Start replay', exact: true }),
  ).toBeVisible()
}
async function round(page: Page, i: number, correct = true) {
  await page.getByRole('button', { name: 'Start replay', exact: true }).click()
  await page.getByRole('button', { name: 'I know it!', exact: true }).click()
  const response = page.waitForResponse((r) =>
    r.url().includes(`/round/${i}/answer`),
  )
  if (correct)
    await page.getByRole('button', { name: words[i], exact: true }).click()
  else
    await page
      .locator('[data-beat-answer]')
      .filter({ hasNotText: words[i] })
      .first()
      .click()
  const answer: BeatAnswer = await (await response).json()
  await expect(page.locator('.jev-play-grid')).toContainText(
    `You: ${beatTime(answer.player_ms)}. Jev: ${beatTime(answer.jev_ms)}.`,
  )
  await expect(
    page.getByText(
      answer.beat
        ? 'You beat Jev to it!'
        : answer.correct
          ? 'Jev got there first. Rematch?'
          : 'That one got away.',
      { exact: true },
    ),
  ).toBeVisible()
  await page
    .getByRole('button', {
      name: i === 5 ? 'See results' : 'Next sketch',
      exact: true,
    })
    .click()
  return answer
}
async function finish(page: Page, correct = true) {
  let last: BeatAnswer | undefined
  for (let i = 0; i < 6; i++) last = await round(page, i, correct)
  await expect(
    page.getByText(`You beat Jev on ${last!.summary!.beats} of 6 sketches`, {
      exact: true,
    }),
  ).toBeVisible()
  return last!.summary!
}

test('six ranked taps and picks show server results, both boards, editable own rows and reload recovery', async ({
  page,
  browserName,
}) => {
  await open(page)
  const summary = await finish(page)
  expect(summary.beats).toBeGreaterThan(0)
  await expect(page.locator('.jev-beat-summary article')).toHaveCount(6)
  const boards = page.getByRole('region', {
    name: 'Beat Jev leaderboards',
    exact: true,
  })
  await expect(boards.getByRole('row', { name: 'Your ranking' })).toHaveCount(2)
  await expect(
    boards.getByText(`You: #${summary.daily_rank} of 1`, { exact: true }),
  ).toHaveCount(2)
  await boards
    .getByRole('button', { name: /Electric Badger/ })
    .first()
    .click()
  await boards.getByRole('textbox').fill('S2 Player')
  await boards.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(boards.getByRole('button', { name: /S2 Player/ })).toHaveCount(2)
  await expect(page.getByTestId('share-card')).toBeVisible()
  if (browserName === 'chromium') {
    await mkdir(SHOTS, { recursive: true })
    await page.mouse.move(0, 0)
    await page.waitForTimeout(700)
    await page.screenshot({
      path: `${SHOTS}/s2-results-${page.viewportSize()!.width}.png`,
      fullPage: true,
    })
  }
  await page.reload()
  await expect(
    page.getByRole('heading', { name: 'Human vs Jev. The results.' }),
  ).toBeVisible()
  await expect(page.locator('.jev-beat-summary article')).toHaveCount(6)
  await expect(
    page.getByText(`You beat Jev on ${summary.beats} of 6 sketches`, {
      exact: true,
    }),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Play again', exact: true }).click()
  await expect(page.getByText('Round 1 / 6', { exact: true })).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Start replay', exact: true }),
  ).toBeVisible()
})

test('leaving a finished game opens a new one next time', async ({ page }) => {
  await open(page)
  await finish(page)
  await page.getByRole('button', { name: 'Back to start', exact: true }).click()
  await page
    .getByRole('button', { name: /Beat Jev/ })
    .first()
    .click()
  await expect(page.getByText('Round 1 / 6', { exact: true })).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Start replay', exact: true }),
  ).toBeVisible()
})

test('stream updates Jev guesses during replay and reconnects with since', async ({
  page,
  request,
}) => {
  await open(page, 'drop')
  await page.getByRole('button', { name: 'Start replay' }).click()
  const first = page.getByTestId('odds').locator('li').first()
  await expect(first).toContainText('snake')
  await expect(first).toContainText('rainbow')
  const observed = (await (await request.get(`${MOCK}/_beat-observed`)).json())
    .calls
  const connections = observed.filter((r: { path: string }) =>
    r.path.includes('/looks?'),
  )
  expect(connections.length).toBeGreaterThanOrEqual(2)
  expect(connections[1].path).toContain('since=250')
  await page.getByRole('button', { name: 'I know it!' }).click()
  await page.getByRole('button', { name: 'apple', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Next sketch' })).toBeVisible()
  const count = connections.length
  await page.waitForTimeout(700)
  const after = (
    await (await request.get(`${MOCK}/_beat-observed`)).json()
  ).calls.filter((r: { path: string }) => r.path.includes('/looks?'))
  expect(after).toHaveLength(count)
})

test('early looks stay buffered until the replay clock reaches their time', async ({
  page,
}) => {
  await page.clock.install()
  await open(page, 'early')
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000)
  await page.getByRole('button', { name: 'Start replay' }).click()
  await expect(page.getByRole('button', { name: 'I know it!' })).toBeVisible()
  // The mock uses its real server clock and has sent the first look by now.
  await page.waitForTimeout(300)
  await expect(page.getByTestId('odds')).not.toContainText('snake')
  await page.clock.runFor(300)
  await expect(page.getByTestId('odds').locator('li').first()).toContainText(
    'snake',
  )
})

test('no tap submits null four seconds after the replay finishes', async ({
  page,
}) => {
  await open(page)
  const start = page.waitForResponse((r) => r.url().endsWith('/round/0/start'))
  await page.getByRole('button', { name: 'Start replay' }).click()
  const { duration_ms } = await (await start).json()
  const answer = await page.waitForRequest(
    (r) => r.url().endsWith('/round/0/answer'),
    { timeout: duration_ms + 7000 },
  )
  expect(answer.postDataJSON().option_id).toBeNull()
  await expect(
    page.getByText('That one got away.', { exact: true }),
  ).toBeVisible()
})

test('choice timeout sends null and a tap after the drawing ends stays uncapped', async ({
  page,
}) => {
  await open(page)
  const start = page.waitForResponse((r) => r.url().endsWith('/round/0/start'))
  await page.getByRole('button', { name: 'Start replay' }).click()
  const { duration_ms } = await (await start).json()
  await page.waitForTimeout(duration_ms + 250)
  const tap = page.waitForRequest((r) => r.url().endsWith('/round/0/buzz'))
  await page.getByRole('button', { name: 'I know it!' }).click()
  expect((await tap).postDataJSON().shown_ms).toBeGreaterThan(duration_ms)
  const answer = await page.waitForRequest(
    (r) => r.url().endsWith('/round/0/answer'),
    { timeout: 7000 },
  )
  expect(answer.postDataJSON().option_id).toBeNull()
  await expect(
    page.getByText('That one got away.', { exact: true }),
  ).toBeVisible()
})

for (const scenario of ['busy', 'network'])
  test(`creation ${scenario} starts the local fallback with its explanation`, async ({
    page,
  }) => {
    await open(page, scenario)
    await expect(
      page.getByText(
        "This game won't count on the leaderboard because Jevoodle's server didn't answer.",
        { exact: true },
      ),
    ).toBeVisible()
    await page.getByRole('button', { name: 'Start replay' }).click()
    await page.getByRole('button', { name: 'I know it!' }).click()
    await page.locator('[data-beat-answer]').first().click()
    await expect(
      page.getByRole('button', { name: 'Next sketch' }),
    ).toBeVisible()
  })

for (const scenario of ['missing', 'expired'])
  test(`a ${scenario} ranked game is interrupted and offers a fresh game`, async ({
    page,
  }) => {
    await open(page, scenario)
    await page.getByRole('button', { name: 'Start replay' }).click()
    await page.getByRole('button', { name: 'I know it!' }).click()
    await expect(
      page.getByRole('heading', { name: 'This game was interrupted.' }),
    ).toBeVisible()
    await expect(page.getByText(/won't count on the leaderboard/)).toHaveCount(
      0,
    )
    const create = page.waitForRequest((r) => r.url().includes('/v1/beat?'))
    await page.getByRole('button', { name: 'Start a new game' }).click()
    await create
    await expect(
      page.getByRole('button', { name: 'Start replay' }),
    ).toBeVisible()
  })

test('reload settles an already started round with null and continues at the next round', async ({
  page,
}) => {
  await open(page)
  await page.getByRole('button', { name: 'Start replay' }).click()
  await expect(page.getByRole('button', { name: 'I know it!' })).toBeVisible()
  const answer = page.waitForRequest((r) => r.url().endsWith('/round/0/answer'))
  await page.reload()
  expect((await answer).postDataJSON().option_id).toBeNull()
  await expect(page.getByText('Round 2 / 6', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Start replay' })).toBeVisible()
})

test('leaderboard switches from drawing to Beat Jev with Today and All time', async ({
  page,
  browserName,
}) => {
  await open(page)
  await finish(page)
  await page.goto('/leaderboard')
  await page.getByRole('button', { name: 'Beat Jev', exact: true }).click()
  await expect(
    page.getByRole('columnheader', { name: 'Seconds ahead' }),
  ).toBeVisible()
  await expect(
    page.getByRole('columnheader', { name: 'Score', exact: true }),
  ).toBeVisible()
  await expect(page.getByText(BEAT_BOARD_RULE, { exact: true })).toBeVisible()
  await page.getByRole('tab', { name: 'All time', exact: true }).click()
  await expect(page.getByRole('row', { name: 'Your ranking' })).toBeVisible()
  if (browserName === 'chromium') {
    await mkdir(SHOTS, { recursive: true })
    await page.mouse.move(0, 0)
    await page.waitForTimeout(700)
    await page.screenshot({
      path: `${SHOTS}/s2-leaderboard-${page.viewportSize()!.width}.png`,
      fullPage: true,
    })
  }
  await page.getByRole('button', { name: 'Drawing', exact: true }).click()
  await expect(page.getByRole('columnheader', { name: 'Points' })).toBeVisible()
})

for (const correct of [true, false])
  test(`verified share sends only game identity and renders ${correct ? 'winning' : 'zero-beat'} text, six times and original strokes`, async ({
    page,
    browserName,
  }) => {
    await open(page)
    const summary = await finish(page, correct)
    if (!correct) expect(summary.beats).toBe(0)
    const create = page.waitForRequest((r) => r.url().endsWith('/v1/share'))
    await page
      .getByRole('button', { name: 'Share the outcome', exact: true })
      .click()
    const body = (await create).postDataJSON()
    expect(Object.keys(body).sort()).toEqual([
      'beat_game_id',
      'client_id',
      'kind',
    ])
    expect(body.kind).toBe('beat')
    await expect(
      page.getByRole('button', { name: 'Post on X', exact: true }),
    ).toBeEnabled()
    const text = page.getByTestId('share-text')
    await expect(text).toContainText(
      summary.beats
        ? `I beat Jev on ${summary.beats} of 6 sketches at Jevoodle. Can you beat it?`
        : 'I took on Jev at Jevoodle. Can you beat it?',
    )
    const url = (await text.innerText()).split(' ').at(-1)!
    const id = url.split('/').at(-1)!
    const payload: PublicShare = await (
      await page.request.get(`${MOCK}/v1/share/${id}`)
    ).json()
    expect(payload.verified).toBe(true)
    expect(payload.rounds).toBe(6)
    expect(payload.results).toHaveLength(6)
    expect(payload.strokes!.length).toBeGreaterThan(0)
    await page.goto(url)
    await expect(
      page.getByRole('heading', {
        name: `Beat Jev on ${summary.beats} of 6`,
        exact: true,
      }),
    ).toBeVisible()
    for (const r of payload.results!)
      await expect(
        page.getByText(
          `You: ${beatTime(r.player_ms)}. Jev: ${beatTime(r.jev_ms)}.`,
          { exact: true },
        ),
      ).toBeVisible()
    const image = await page.request.get(`${url}/opengraph-image`, {
      headers: { 'user-agent': 'Twitterbot/1.0' },
    })
    expect(image.status()).toBe(200)
    expect(image.headers()['content-type']).toContain('image/png')
    const png = await image.body()
    expect(png.length).toBeLessThan(300000)
    if (browserName === 'chromium') {
      await mkdir(SHOTS, { recursive: true })
      await writeFile(
        `${SHOTS}/s2-verified-${correct ? 'win' : 'zero'}-${page.viewportSize()!.width}.png`,
        png,
      )
    }
  })

test('Beat share wording preserves legacy and zero results', () => {
  expect(shareCopy({ kind: 'beat', verified: true, beats: 4, rounds: 6 })).toBe(
    'I beat Jev on 4 of 6 sketches at Jevoodle. Can you beat it? #Jevoodle',
  )
  expect(shareCopy({ kind: 'beat', verified: true, beats: 0, rounds: 6 })).toBe(
    'I took on Jev at Jevoodle. Can you beat it? #Jevoodle',
  )
  expect(shareCopy({ kind: 'beat' })).toBe(
    'I took on Jev at Jevoodle. Can you beat it? #Jevoodle',
  )
})
