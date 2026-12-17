import { test, expect, type Page, type APIRequestContext } from './browser'
import { standaloneHost } from './host-page'
import { waitForRound } from './round-flow'
import { mkdir } from 'node:fs/promises'

const BASE = '/preview/draw'
const SHOTS = '/tmp/jevoodle-challenge'
const intro = 'Play six words. Then send the same six to a friend.'
const send = (page: Page) =>
  page.getByRole('region', { name: 'Send your challenge', exact: true })
test.setTimeout(120000)
test.beforeEach(async ({ page, request }) => {
  await request.post('http://localhost:4311/_competition-reset', { data: {} })
  await standaloneHost(page)
  await page.addInitScript(() => {
    Object.assign(window, {
      challengeCalls: [],
      opened: [],
      copied: '',
      shared: null,
    })
    window.addEventListener('jevoodle:mock', (event) => {
      ;(window as unknown as { challengeCalls: unknown[] }).challengeCalls.push(
        (event as CustomEvent).detail,
      )
    })
    window.open = ((url: string) => {
      ;(window as unknown as { opened: string[] }).opened.push(url)
      return null
    }) as typeof window.open
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) =>
          Object.assign(window, { copied: text }),
      },
    })
  })
})
async function calls(page: Page) {
  return page.evaluate(() =>
    (
      window as unknown as {
        challengeCalls: { path: string; body: Record<string, unknown> }[]
      }
    ).challengeCalls.filter((c) => c.path === '/game'),
  )
}
async function shot(page: Page, name: string) {
  if (test.info().project.name.startsWith('webkit')) return
  await mkdir(SHOTS, { recursive: true })
  await page.screenshot({
    path: `${SHOTS}/${name}-${page.viewportSize()!.width}.png`,
    fullPage: true,
    animations: 'disabled',
  })
}
async function skip(page: Page, last = false) {
  await waitForRound(page)
  const canvas = page.getByTestId('drawing-canvas')
  await canvas.scrollIntoViewIfNeeded()
  const box = (await canvas.boundingBox())!
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.4)
  await page.mouse.down()
  for (let i = 1; i <= 12; i++)
    await page.mouse.move(
      box.x + box.width * (0.2 + i / 25),
      box.y + box.height * (0.4 + Math.sin(i / 2) * 0.12),
    )
  await page.mouse.up()
  await page.getByRole('button', { name: 'Skip', exact: true }).click()
  await page
    .getByRole('button', {
      name: last ? 'See results' : 'Next round',
      exact: true,
    })
    .click()
}
async function finish(page: Page, from = 0) {
  for (let i = from; i < 6; i++) await skip(page, i === 5)
}
async function start(page: Page, suffix = '') {
  await page.goto(BASE + suffix)
  await page
    .getByRole('button', { name: 'Challenge a friend', exact: true })
    .click()
}
async function savedPlayer(page: Page, id = crypto.randomUUID()) {
  await page.addInitScript(
    (id) => localStorage.setItem('jevoodle.client_id', id),
    id,
  )
  return id
}
async function fixtureGame(
  request: APIRequestContext,
  client: string,
  score: number,
  extra = {},
  count = 6,
) {
  const id = crypto.randomUUID()
  await request.post('http://localhost:4311/_fixtures', {
    data: { id, game: { client_id: client, mode: 'classic', ...extra } },
  })
  for (let i = 0; i < count; i++) {
    const points = Math.floor(score / count) + (i < score % count ? 1 : 0)
    await request.post('http://localhost:4311/_fixtures', {
      data: {
        id: crypto.randomUUID(),
        game_id: id,
        round: {
          word: 'cat',
          score: points,
          outcome: points ? 'won' : 'skipped',
          server_ms: points ? 20000 - points * 10 : 3000,
          strokes: [],
        },
      },
    })
  }
  return id
}
async function ownChallenge(page: Page, request: APIRequestContext) {
  const client = await savedPlayer(page)
  const game = await fixtureGame(request, client, 4350)
  const { challenge_id: id } = await (
    await request.post('http://localhost:4311/v1/challenge', {
      data: { client_id: client, game_id: game },
    })
  ).json()
  return { id: id as string, client }
}

test('direct challenge survives waiting, round-one line only, automatic single link and social/copy buttons', async ({
  page,
}) => {
  let creates = 0
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/__mock/v1/challenge', async (route) => {
    creates++
    await pending
    await route.continue()
  })
  await start(page, '?mock_wait=busy')
  await expect(
    page.getByRole('heading', { name: /waiting|line/i }),
  ).toBeVisible()
  await expect(page.getByTestId('challenge-countdown')).toHaveText(intro, {
    timeout: 15000,
  })
  await shot(page, 'countdown')
  const box = await page.getByTestId('challenge-countdown').boundingBox()
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width)
  await skip(page)
  await expect(page.getByTestId('round-countdown')).toBeVisible()
  await expect(page.getByTestId('challenge-countdown')).toHaveCount(0)
  await finish(page, 1)
  await expect(send(page).getByText('Making your link…')).toBeVisible()
  for (const name of [
    'WhatsApp',
    'Post on X',
    'Share on Facebook',
    'Copy link',
  ])
    await expect(
      send(page).getByRole('button', { name, exact: true }),
    ).toBeDisabled()
  release()
  await expect(
    send(page).getByRole('button', { name: 'Copy link', exact: true }),
  ).toBeEnabled()
  const message = send(page).getByTestId('challenge-message')
  const text = 'I scored 0 on Jevoodle. Same 6 words. Can you beat me?'
  const url = await message.locator('span').innerText()
  expect(url).toMatch(/^http:\/\/localhost:4310\/preview\/draw\/c\//)
  await expect(message).toHaveText(`${text} ${url}`)
  await expect(send(page)).toContainText('0 points. Can a friend beat it?')
  await expect(
    send(page).getByRole('button', { name: 'Send to a friend' }),
  ).toHaveCount(0)
  for (const name of ['WhatsApp', 'Post on X', 'Share on Facebook'])
    await send(page).getByRole('button', { name, exact: true }).click()
  const opened = await page.evaluate(
    () => (window as unknown as { opened: string[] }).opened,
  )
  const [whatsapp, x, facebook] = opened.map((url) => new URL(url))
  expect(whatsapp.origin + whatsapp.pathname).toBe('https://wa.me/')
  expect(whatsapp.searchParams.get('text')).toBe(`${text} ${url}`)
  expect(x.origin + x.pathname).toBe('https://x.com/intent/tweet')
  expect(x.searchParams.get('text')).toBe(text)
  expect(x.searchParams.get('url')).toBe(url)
  expect(facebook.origin + facebook.pathname).toBe(
    'https://www.facebook.com/sharer/sharer.php',
  )
  expect(facebook.searchParams.get('u')).toBe(url)
  await send(page)
    .getByRole('button', { name: 'Copy link', exact: true })
    .click()
  expect(
    await page.evaluate(() => (window as unknown as { copied: string }).copied),
  ).toBe(url)
  expect(creates).toBe(1)
  expect((await calls(page)).every((c) => c.body.mode === 'classic')).toBe(true)
  await shot(page, 'send')
  await page.getByRole('button', { name: 'Play again', exact: true }).click()
  await expect(page.getByTestId('round-countdown')).toBeVisible()
  await expect(page.getByTestId('challenge-countdown')).toHaveCount(0)
  await finish(page)
  await expect(send(page)).toHaveCount(0)
  await expect(
    page.getByRole('button', { name: 'Challenge a friend: same 6 words' }),
  ).toBeVisible()
  expect(creates).toBe(1)
})

for (const serverMessage of ['Please try in a moment.', undefined])
  test(`creation failure and retry: ${serverMessage || 'fallback'}`, async ({
    page,
  }) => {
    let creates = 0
    await page.route('**/__mock/v1/challenge', async (route) => {
      creates++
      if (creates === 1)
        await route.fulfill({
          status: 503,
          json: { error: 'busy', message: serverMessage },
        })
      else await route.continue()
    })
    await start(page)
    await finish(page)
    await expect(send(page).getByRole('alert')).toHaveText(
      serverMessage || "Couldn't make your link.",
    )
    await expect(
      send(page).getByRole('button', { name: 'Copy link', exact: true }),
    ).toBeDisabled()
    await send(page)
      .getByRole('button', { name: 'Try again', exact: true })
      .click()
    await expect(
      send(page).getByRole('button', { name: 'Copy link', exact: true }),
    ).toBeEnabled()
    expect(creates).toBe(2)
    await expect(send(page).getByRole('alert')).toHaveCount(0)
  })

test('phone share comes first with text and link; own link keeps board and practice without self comparison', async ({
  page,
  request,
}) => {
  const { id } = await ownChallenge(page, request)
  let creates = 0
  page.on('request', (r) => {
    if (r.url().endsWith('/v1/challenge') && r.method() === 'POST') creates++
  })
  await page.addInitScript(() => {
    const match = window.matchMedia.bind(window)
    window.matchMedia = (query) =>
      query === '(pointer: coarse)'
        ? { ...match(query), matches: true }
        : match(query)
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async (payload: ShareData) => {
        Object.assign(window, { shared: payload })
      },
    })
  })
  await page.goto(`${BASE}/c/${id}`)
  await expect(
    page.getByRole('heading', { name: 'Your challenge', exact: true }),
  ).toBeVisible()
  await expect(page.locator('.jev-compare-grid')).toHaveCount(0)
  await expect(
    page.getByRole('heading', { name: 'Challenge board', exact: true }),
  ).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Play for practice' }),
  ).toBeVisible()
  await expect(send(page).getByRole('button').first()).toHaveText(
    'Send to a friend',
  )
  await expect(send(page)).toContainText('4,350 points. Can a friend beat it?')
  await send(page).getByRole('button', { name: 'Send to a friend' }).click()
  expect(
    await page.evaluate(
      () => (window as unknown as { shared: ShareData }).shared,
    ),
  ).toEqual({
    title: 'Jevoodle',
    text: 'I scored 4,350 on Jevoodle. Same 6 words. Can you beat me?',
    url: `http://localhost:4310${BASE}/c/${id}`,
  })
  expect(creates).toBe(0)
  await shot(page, 'own-link')
  await page.getByRole('button', { name: 'Play for practice' }).click()
  await finish(page)
  await page.getByRole('button', { name: 'Make a new challenge' }).click()
  await expect(page.getByTestId('challenge-countdown')).toHaveText(intro)
})

for (const creator of ['Singing Quokka', ''])
  test(`friend result challenges back with ${creator || 'fallback name'}`, async ({
    page,
  }) => {
    await page.route('**/__mock/v1/challenge/friend____?*', async (route) => {
      const data = await (await route.fetch()).json()
      await route.fulfill({
        json: {
          ...data,
          creator,
          entries: data.entries.map(
            (entry: { creator?: boolean; name: string }) =>
              entry.creator
                ? { ...entry, name: creator || 'Your friend' }
                : entry,
          ),
        },
      })
    })
    await page.goto(`${BASE}/c/friend____`)
    await page
      .getByRole('button', { name: 'Accept challenge', exact: true })
      .click()
    await finish(page)
    await expect(page.locator('.jev-compare-grid')).toBeVisible()
    await expect(
      page.getByRole('heading', { name: 'Challenge board', exact: true }),
    ).toBeVisible()
    const name = creator || 'your friend'
    await expect(
      page.getByRole('button', { name: `Challenge ${name} back` }),
    ).toBeVisible()
    if (creator) await shot(page, 'friend-result')
    await page.getByRole('button', { name: `Challenge ${name} back` }).click()
    await expect(page.getByTestId('challenge-countdown')).toHaveText(
      `Play six new words. Then send them to ${name}.`,
    )
    await finish(page)
    await expect(send(page)).toContainText(`0 points. Can ${name} beat it?`)
    await expect(
      send(page).getByRole('button', { name: 'Copy link', exact: true }),
    ).toBeEnabled()
    expect((await calls(page)).map((c) => c.body.mode)).toEqual([
      'duel',
      'classic',
    ])
  })

for (const best of [4950, 4150, 4350])
  test(`start note ${best}, newest challenge only, after Play small print`, async ({
    page,
  }) => {
    const client = await savedPlayer(page)
    let queries = 0
    await page.route('**/__mock/v1/challenges?*', async (route) => {
      queries++
      expect(new URL(route.request().url()).searchParams.get('client_id')).toBe(
        client,
      )
      await route.fulfill({
        json: {
          challenges: [1, 3, 2, 4].map((n) => ({
            challenge_id: `note-${n}`,
            score: 4350,
            friends: n === 4 ? 1 : 2,
            best: { name: 'Singing Quokka', score: best },
            latest_at: `2026-12-16T09:30:0${n}-06:00`,
          })),
        },
      })
    })
    await page.goto(BASE)
    const note = page.getByLabel('Your challenge activity')
    const verdict =
      best > 4350
        ? 'Singing Quokka beat you by 600.'
        : best < 4350
          ? "You're ahead by 200."
          : 'Singing Quokka tied your score.'
    await expect(note.locator('p').first()).toHaveText(
      `Your challenge: 1 friend played. ${verdict} See the board`,
    )
    await expect(note.locator('p')).toHaveCount(1)
    await expect(note.getByRole('link')).toHaveCount(1)
    await expect(note.getByRole('link')).toHaveAttribute(
      'href',
      `http://localhost:4310${BASE}/c/note-4`,
    )
    expect(queries).toBe(1)
    expect(
      await note.evaluate(
        (el) =>
          !!(
            el.compareDocumentPosition(
              document.querySelector('.jev-short-notice')!,
            ) & Node.DOCUMENT_POSITION_PRECEDING
          ),
      ),
    ).toBe(true)
    if (best === 4950) await shot(page, 'start-note')
  })

for (const result of ['empty', 'failure', 'pending', 'first visit'])
  test(`no activity note for ${result}, start never blocked`, async ({
    page,
  }) => {
    if (result !== 'first visit') await savedPlayer(page)
    let queries = 0
    await page.route('**/__mock/v1/challenges?*', async (route) => {
      queries++
      if (result === 'pending') return
      await route.fulfill(
        result === 'failure'
          ? { status: 503, json: { error: 'busy' } }
          : { json: { challenges: [] } },
      )
    })
    await page.goto(BASE)
    await expect(
      page.getByRole('button', { name: 'Play', exact: true }),
    ).toBeEnabled()
    await expect(page.getByLabel('Your challenge activity')).toHaveCount(0)
    if (result === 'first visit') {
      expect(queries).toBe(0)
      expect(
        await page.evaluate(() => localStorage.getItem('jevoodle.client_id')),
      ).toBeNull()
    } else await expect.poll(() => queries).toBe(1)
  })

test('mock activity includes only own challenges and completed first tries, using latest friend finish', async ({
  page,
  request,
}) => {
  const { client, id } = await ownChallenge(page, request)
  const get = async (who = client) =>
    (
      await request.get(`http://localhost:4311/v1/challenges?client_id=${who}`)
    ).json()
  expect((await get()).challenges).toEqual([])
  await fixtureGame(request, client, 9900, { mode: 'duel', challenge_id: id })
  const first = crypto.randomUUID(),
    second = crypto.randomUUID()
  await fixtureGame(request, first, 4950, { mode: 'duel', challenge_id: id })
  const before = (await get()).challenges[0].latest_at
  await fixtureGame(request, first, 9999, { mode: 'duel', challenge_id: id })
  expect((await get()).challenges[0].latest_at).toBe(before)
  await fixtureGame(request, second, 200, { mode: 'duel', challenge_id: id }, 1)
  await fixtureGame(request, second, 9999, { mode: 'duel', challenge_id: id })
  await fixtureGame(request, crypto.randomUUID(), 4000, {
    mode: 'duel',
    challenge_id: id,
  })
  const rows = (await get()).challenges
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({
    challenge_id: id,
    score: 4350,
    friends: 2,
    best: { name: 'Electric Badger', score: 4950 },
  })
  expect(Date.parse(rows[0].latest_at)).toBeGreaterThan(Date.parse(before))
  expect((await get(crypto.randomUUID())).challenges).toEqual([])
})

test('Challenge a friend shares Play availability and locks during admission', async ({
  page,
}) => {
  await page.goto(BASE + '?mock_status_slow=1&mock_wait=always')
  const play = page.getByRole('button', { name: 'Play', exact: true })
  const challenge = page.getByRole('button', {
    name: 'Challenge a friend',
    exact: true,
  })
  await expect(play).toBeDisabled()
  await expect(challenge).toBeDisabled()
  await expect(play).toBeEnabled()
  await expect(challenge).toBeEnabled()
  await challenge.click()
  await expect(
    page.getByRole('heading', { name: "You're in line" }),
  ).toBeVisible()
  await expect(
    page.getByRole('button', {
      name: 'Challenge a friend',
      exact: true,
      includeHidden: true,
    }),
  ).toBeDisabled()
  await page.getByRole('button', { name: 'Leave the line' }).click()
  await expect(challenge).toBeEnabled()
  await play.click()
  await expect(
    page.getByRole('heading', { name: "You're in line" }),
  ).toBeVisible()
  expect((await calls(page)).every((c) => c.body.mode === 'classic')).toBe(true)
})

test('leaving a challenge and choosing Play or Daily clears its countdown intent', async ({
  page,
}) => {
  await start(page)
  await expect(page.getByTestId('challenge-countdown')).toHaveText(intro)
  await page.getByRole('button', { name: 'Back to start', exact: true }).click()
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(page.getByTestId('round-countdown')).toBeVisible()
  await expect(page.getByTestId('challenge-countdown')).toHaveCount(0)
  await page.getByRole('button', { name: 'Back to start', exact: true }).click()
  await page.getByRole('button', { name: 'Daily', exact: true }).click()
  await page.getByRole('button', { name: 'Play today’s Daily' }).click()
  await expect(page.getByTestId('round-countdown')).toBeVisible()
  await expect(page.getByTestId('challenge-countdown')).toHaveCount(0)
})
