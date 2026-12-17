import { test, expect, type Page } from './browser'
import { standaloneHost } from './host-page'
import { mkdir } from 'node:fs/promises'
const BASE = '/preview/draw'
const SHOTS =
  process.env.JEVOODLE_SCREEN_DIR ||
  '/tmp/jevoodle-public-check'
type Mode = 'classic' | 'daily' | 'duel' | 'teach' | 'challenge'
type Entry = {
  type: string
  at: number
  path?: string
  body?: unknown
  retry_ms?: number
}
test.setTimeout(65000)
async function enter(page: Page, mode: Mode, scenario: string) {
  const entries: Entry[] = []
  await page.exposeFunction('recordAdmission', (e: Entry) => entries.push(e))
  await page.addInitScript(() => {
    for (const type of ['jevoodle:mock', 'jevoodle:waiting-reply'])
      window.addEventListener(type, (event) => {
        const record = (
          window as unknown as { recordAdmission: (e: unknown) => void }
        ).recordAdmission
        record({
          type,
          at: performance.now(),
          ...(event as CustomEvent).detail,
        })
      })
  })
  await standaloneHost(page)
  const path =
    mode === 'daily' ? '/daily' : mode === 'duel' ? '/c/friend____' : ''
  await page.goto(
    `${BASE}${path}?mock_wait=${scenario}${mode === 'challenge' ? '&teach=mock-lesson' : ''}`,
  )
  if (mode === 'teach') {
    await page
      .getByRole('button', { name: 'Teach Jev a word', exact: true })
      .click()
    await page
      .getByRole('textbox', { name: 'What’s it called?' })
      .fill('zibloop')
    for (let i = 1; i <= 3; i++) {
      const canvas = page.getByRole('img', {
        name: `Example ${i} canvas`,
        exact: true,
      })
      const box = (await canvas.boundingBox())!
      await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.3)
      await page.mouse.down()
      await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.6, {
        steps: 12,
      })
      await page.mouse.up()
    }
    await page.getByRole('button', { name: 'Teach Jev, then test it' }).click()
  } else {
    const label =
      mode === 'daily'
        ? 'Play today’s Daily'
        : mode === 'duel'
          ? 'Accept challenge'
          : mode === 'challenge'
            ? 'Play'
            : 'Play'
    await page.getByRole('button', { name: label, exact: true }).click()
  }
  await expect(
    page.getByRole('heading', { name: "You're in line", exact: true }),
  ).toBeVisible()
  await expect(page.getByTestId('waiting-position')).toContainText('#12')
  return entries
}
const games = (rows: Entry[]) => rows.filter((e) => e.path === '/game')
async function admitted(page: Page) {
  await expect(page.getByTestId('target-word')).toBeVisible({
    timeout: 15000,
  })
  await expect(
    page.getByRole('region', { name: 'Waiting for a game' }),
  ).toBeHidden()
}
for (const width of [390, 1440]) {
  test.describe(`waiting at ${width}px`, () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 900 } })
    test.beforeEach(async ({ request }) => {
      await request.post('http://localhost:4311/_competition-reset', {
        data: {},
      })
    })
    for (const mode of [
      'classic',
      'daily',
      'duel',
      'teach',
      'challenge',
    ] as const) {
      test(`${mode}: advertised delays, identical body and automatic admission`, async ({
        page,
      }) => {
        let gameFixtures = 0
        page.on('request', (r) => {
          if (r.url().endsWith('/_fixtures') && r.postDataJSON()?.game)
            gameFixtures++
        })
        const entries = await enter(page, mode, 'sequence')
        expect(gameFixtures).toBe(0)
        await expect(page.getByTestId('target-word')).toBeHidden()
        await expect(page.getByTestId('waiting-position')).toHaveAttribute(
          'aria-live',
          'polite',
        )
        await expect(
          page.getByRole('heading', {
            name: "You're in line",
            exact: true,
          }),
        ).toBeFocused()
        if (mode === 'daily') {
          await expect(
            page.getByText(
              "Your Daily hasn't started yet, so waiting doesn't use it.",
            ),
          ).toBeVisible()
          const played = await page.evaluate(async () => {
            const id = localStorage.getItem('jevoodle.client_id')
            return (
              await fetch(`/preview/draw/__mock/v1/daily?client_id=${id}`).then(
                (r) => r.json(),
              )
            ).played
          })
          expect(played).toBe(false)
        }
        if (mode === 'duel')
          await expect(
            page.getByText(
              "Your friend's challenge is saved and waiting for you.",
            ),
          ).toBeVisible()
        await expect(page.getByTestId('waiting-position')).toContainText('#3')
        await admitted(page)
        const polls = games(entries),
          replies = entries.filter((e) => e.type === 'jevoodle:waiting-reply')
        expect(polls).toHaveLength(3)
        expect(replies.map((r) => r.retry_ms)).toEqual([1000, 2000])
        expect(polls.map((r) => JSON.stringify(r.body))).toEqual(
          Array(3).fill(JSON.stringify(polls[0].body)),
        )
        for (let i = 0; i < 2; i++) {
          expect(polls[i + 1].at - replies[i].at).toBeGreaterThanOrEqual(
            replies[i].retry_ms! - 35,
          )
          expect(polls[i + 1].at - replies[i].at).toBeLessThan(
            replies[i].retry_ms! + 3000,
          )
        }
        expect(gameFixtures).toBe(1)
        if (mode === 'teach')
          expect(entries.filter((e) => e.path === '/teach')).toHaveLength(1)
      })
      test(`${mode}: leaving stops polling and restores the source screen`, async ({
        page,
        browserName,
      }) => {
        const entries = await enter(page, mode, 'always')
        if (
          browserName === 'chromium' &&
          ['classic', 'daily', 'duel'].includes(mode)
        ) {
          await mkdir(SHOTS, { recursive: true })
          await page.screenshot({
            path: `${SHOTS}/${mode}-${width}.png`,
            scale: 'css',
          })
        }
        await page
          .getByRole('button', { name: 'Leave the line', exact: true })
          .click()
        const count = games(entries).length
        await expect(
          page.getByRole('region', { name: 'Waiting for a game' }),
        ).toBeHidden()
        if (mode === 'teach')
          await expect(
            page.getByRole('textbox', { name: 'What’s it called?' }),
          ).toHaveValue('zibloop')
        else
          await expect(
            page.getByRole('button', {
              name:
                mode === 'daily'
                  ? 'Play today’s Daily'
                  : mode === 'duel'
                    ? 'Accept challenge'
                    : mode === 'challenge'
                      ? 'Play'
                      : 'Play',
              exact: true,
            }),
          ).toBeVisible()
        await page.waitForTimeout(2400)
        expect(games(entries)).toHaveLength(count)
        await expect(page.getByTestId('target-word')).toBeHidden()
      })
      test(`${mode}: reconnecting retains the place and recovers`, async ({
        page,
      }) => {
        const entries = await enter(page, mode, 'reconnect')
        await expect(
          page.getByText('Reconnecting...', { exact: true }),
        ).toBeVisible({ timeout: 6000 })
        await expect(page.getByTestId('waiting-position')).toContainText('#12')
        await expect(page.getByTestId('waiting-position')).toContainText('#3')
        await expect(
          page.getByText('Reconnecting...', { exact: true }),
        ).toBeHidden()
        await admitted(page)
        const polls = games(entries)
        expect(polls).toHaveLength(5)
        expect(
          polls.every(
            (p) => JSON.stringify(p.body) === JSON.stringify(polls[0].body),
          ),
        ).toBe(true)
        expect(polls[2].at - polls[1].at).toBeGreaterThanOrEqual(965)
        expect(polls[3].at - polls[2].at).toBeGreaterThanOrEqual(965)
        if (mode === 'teach')
          expect(entries.filter((e) => e.path === '/teach')).toHaveLength(1)
      })
    }
    test('missing delay defaults to 2000 ms', async ({ page }) => {
      const entries = await enter(page, 'classic', 'fallback')
      await admitted(page)
      const reply = entries.find((e) => e.type === 'jevoodle:waiting-reply')!
      expect(games(entries)[1].at - reply.at).toBeGreaterThanOrEqual(1965)
    })
    test('30 seconds of failures returns to the existing error screen', async ({
      page,
    }) => {
      await page.clock.install()
      const entries = await enter(page, 'classic', 'offline')
      await expect(
        page.getByText('Reconnecting...', { exact: true }),
      ).toBeVisible({ timeout: 6000 })
      await page.clock.fastForward(31000)
      await expect(
        page.getByRole('heading', { name: 'Jev’s line went quiet.' }),
      ).toBeVisible()
      const count = games(entries).length
      await page.clock.fastForward(10000)
      expect(games(entries)).toHaveLength(count)
    })
    for (const scenario of ['resting', 'update'])
      test(`${scenario}: HTTP errors retain existing handling`, async ({
        page,
      }) => {
        const entries = await enter(page, 'classic', scenario)
        await expect(
          page.getByRole('heading', {
            name:
              scenario === 'resting'
                ? 'Jev is resting.'
                : 'Jev’s line went quiet.',
          }),
        ).toBeVisible()
        await page.waitForTimeout(2200)
        expect(games(entries)).toHaveLength(2)
      })
    test('cancel during an in-flight admission ignores a late response', async ({
      page,
    }) => {
      const entries = await enter(page, 'classic', 'late')
      await expect.poll(() => games(entries).length).toBe(2)
      await page
        .getByRole('button', { name: 'Leave the line', exact: true })
        .click()
      await page.waitForTimeout(3000)
      expect(games(entries)).toHaveLength(2)
      await expect(page.getByTestId('target-word')).toBeHidden()
      await expect(
        page.getByRole('button', { name: 'Play', exact: true }),
      ).toBeEnabled()
    })
    test('query-only route changes stop polling', async ({ page }) => {
      const entries = await enter(page, 'classic', 'always')
      await page.evaluate(() =>
        window.history.pushState(null, '', '?changed=1'),
      )
      await expect(
        page.getByRole('heading', { name: "You're in line" }),
      ).toBeHidden()
      const count = games(entries).length
      await page.waitForTimeout(2400)
      expect(games(entries)).toHaveLength(count)
    })
    test('internal navigation and unmount stop polling', async ({ page }) => {
      const entries = await enter(page, 'classic', 'always')
      await page
        .getByRole('button', { name: 'Leaderboards', exact: true })
        .click()
      const count = games(entries).length
      await page.waitForTimeout(2400)
      expect(games(entries)).toHaveLength(count)
      await page.goto(BASE + '?mock_wait=always')
      await page.getByRole('button', { name: 'Play', exact: true }).click()
      await expect(
        page.getByRole('heading', { name: "You're in line" }),
      ).toBeVisible()
      await page.goto(BASE + '/leaderboard')
      const after = games(entries).length
      await page.waitForTimeout(2400)
      expect(games(entries)).toHaveLength(after)
    })
  })
}
