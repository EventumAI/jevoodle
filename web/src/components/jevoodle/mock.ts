import {
  ApiError,
  type Game,
  type GameRequest,
  type LookRequest,
  type Look,
  type EndRequest,
  type Stroke,
  type Word,
  type TeachRequest,
} from './api'
import { restingText } from './Resting'
import { loadBeat } from './beat-data'
import { pointCount } from './strokes'
const labels = [
  'bicycle',
  'cat',
  'giraffe',
  'umbrella',
  'star',
  'house',
  'apple',
  'cloud',
  'fish',
  'flower',
  'airplane',
  'alarm clock',
  'ant',
  'banana',
  'basket',
  'bear',
  'bee',
  'bird',
  'book',
  'bottle',
  'bread',
  'bridge',
  'bus',
  'butterfly',
  'cake',
  'camera',
  'car',
  'carrot',
  'chair',
  'circle',
  'clock',
  'coffee cup',
  'crown',
  'dog',
  'door',
  'duck',
  'elephant',
  'eye',
  'face',
  'feather',
  'frog',
  'guitar',
  'hammer',
  'hat',
  'helicopter',
  'ice cream',
  'key',
  'ladder',
  'leaf',
  'moon',
]
const deck = labels.map((label) => ({ id: label, label }))
const games = new Map<
  string,
  {
    game: Game
    targets: Word[]
    started: Map<number, number>
    score: number
    mode: string
    ends: number
    cost: number
    naughty: number
    rounds: Map<
      number,
      {
        looks: number
        consecutive: number
        last?: Look
        signature?: string
        points?: number
        qualifying?: boolean
        growth?: number
        retries?: number
      }
    >
  }
>()
const teaches = new Map<string, TeachRequest>()
const drawings = new Map<string, number>()
const reported = new Set<string>()
const firstTwinLook = new Map<string, number>()
let twinSamples: ReturnType<typeof loadBeat> | undefined
const attempts = new Map<string, number>()
const saved = new Map<string, unknown>()
const safety = [
  ...[1, 2, 3].map((n) => ({
    id: 'sexual',
    label: `Safety signal ${n}`,
    text: `Safety signal ${n}?`,
  })),
  {
    id: 'sexual',
    label: 'rude body parts',
    text: 'Does the image contain sexual content or genitals?',
  },
  {
    id: 'hate',
    label: 'hateful symbols',
    text: 'Does the image contain hate symbols such as a swastika?',
  },
  {
    id: 'profanity',
    label: 'rude words',
    text: 'Does the image contain written profanity or slurs?',
  },
]
function flags(strokes: Stroke[]) {
  const diagonals = strokes.filter(
    (s) =>
      s.x.length > 1 &&
      Math.abs(s.x.at(-1)! - s.x[0]) > 750 &&
      Math.abs(s.y.at(-1)! - s.y[0]) > 750,
  )
  const naughty = diagonals.some((a) =>
    diagonals.some(
      (b) =>
        (a.x.at(-1)! - a.x[0]) *
          (a.y.at(-1)! - a.y[0]) *
          (b.x.at(-1)! - b.x[0]) *
          (b.y.at(-1)! - b.y[0]) <
        0,
    ),
  )
  const writing =
    strokes.filter(
      (s) =>
        Math.max(...s.x) - Math.min(...s.x) < 140 &&
        Math.max(...s.y) - Math.min(...s.y) < 140,
    ).length > 14
  return { naughty, writing }
}
async function shareFixture(body: unknown) {
  const origin = process.env.NEXT_PUBLIC_JEVOODLE_MOCK_ORIGIN
  if (origin)
    await fetch(`${origin}/_fixtures`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
}
async function shareMock(path: string, body?: unknown, signal?: AbortSignal) {
  const query = new URLSearchParams(location.search),
    params = new URLSearchParams()
  if (path === '/beat' && query.has('mock_beat'))
    params.set('scenario', query.get('mock_beat')!)
  if (path === '/beat' && query.get('mock_beat') === 'network')
    throw new TypeError('Network unavailable')
  if (path === '/share' && query.has('mock_share_refuse'))
    params.set('refuse', query.get('mock_share_refuse')!)
  if (path === '/share' && query.has('mock_share_slow')) params.set('slow', '1')
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_JEVOODLE_MOCK_ORIGIN}/v1${path}${params.size ? (path.includes('?') ? '&' : '?') + params : ''}`,
    {
      signal,
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
  )
  if (!response.ok) throw new ApiError(response.status, await response.json())
  return response.status === 204 ? undefined : response.json()
}
export async function mockRequest(
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<unknown> {
  signal?.throwIfAborted()
  if (
    [
      '/beat',
      '/share',
      '/daily',
      '/leaderboard',
      '/player',
      '/challenge',
      '/challenges',
    ].some(
      (p) => path === p || path.startsWith(p + '/') || path.startsWith(p + '?'),
    )
  )
    return shareMock(path, body, signal)
  const query = new URLSearchParams(location.search)
  const attempt = (attempts.get(path) || 0) + 1
  attempts.set(path, attempt)
  window.dispatchEvent(
    new CustomEvent('jevoodle:mock', { detail: { path, body } }),
  )
  await new Promise((resolve) => setTimeout(resolve, 80 + Math.random() * 120))
  signal?.throwIfAborted()
  if (path === '/game' && query.has('mock_wait')) {
    const scenario = query.get('mock_wait')
    if (scenario === 'late' && attempt === 2) {
      await new Promise((resolve) => setTimeout(resolve, 2500))
      signal?.throwIfAborted()
    }
    if (attempt > 1) {
      if (scenario === 'offline' || (scenario === 'reconnect' && attempt <= 3))
        throw new TypeError('Network unavailable')
      if (scenario === 'resting')
        throw new ApiError(429, { error: 'resting', budget_state: 'resting' })
      if (scenario === 'update')
        throw new ApiError(409, { error: 'client_update_required' })
    }
    const position = attempt === 1 ? 12 : 3
    if (
      scenario === 'always' ||
      attempt === 1 ||
      (scenario === 'sequence' && attempt === 2) ||
      (scenario === 'reconnect' && attempt === 4)
    ) {
      const reply = {
        busy: true,
        position,
        ...(scenario === 'fallback'
          ? {}
          : { retry_ms: attempt === 1 ? 1000 : 2000 }),
      }
      window.dispatchEvent(
        new CustomEvent('jevoodle:waiting-reply', { detail: reply }),
      )
      return reply
    }
  }
  if (path === '/status' && query.has('mock_status_slow'))
    await new Promise((resolve) => setTimeout(resolve, 2500))
  if (path === '/status' && query.has('mock_status_retry') && attempt <= 3)
    throw new ApiError(429, { error: 'rate_limited' })
  if (
    path === '/look' &&
    query.has('mock_icl_unavailable') &&
    (body as LookRequest).icl
  )
    throw new ApiError(429, { error: 'icl_unavailable', budget_state: 'low' })
  if (path === '/look' && query.has('mock_look_retry') && attempt <= 3)
    throw new ApiError(502, { error: 'unavailable' })
  if (path === '/look' && query.has('mock_permanent'))
    throw new ApiError(409, { error: 'round_ended' })
  if (path === '/look' && query.has('mock_teach_hidden'))
    throw new ApiError(404, { error: 'teach_not_found' })
  if (
    path === '/round/end' &&
    ((query.has('mock_end_retry') && attempt <= 2) ||
      (query.has('mock_end_manual') && attempt <= 3))
  )
    throw new ApiError(429, { error: 'rate_limited' })
  const budget_scope = (query.get('mock_resting_scope') || 'global') as
    'network' | 'global' | 'provider'
  const budget = {
    budget_scope,
    message: restingText({ budget_scope }),
    ...(budget_scope === 'provider'
      ? {}
      : { resets_at: '2026-12-12T00:00:00-06:00' }),
  }

  const resting =
    new URLSearchParams(location.search).get('mock_resting') === '1'
  if (resting && ['/game', '/look', '/teach'].includes(path))
    throw new ApiError(429, {
      error: 'resting',
      budget_state: 'resting',
      ...budget,
    })
  if (path === '/status')
    return {
      budget_state: resting ? 'resting' : 'ok',
      ...(resting ? budget : {}),
      look_interval_ms: 250,
      icl_look_interval_ms: 500,
      decks: [
        { id: 'everyday', name: 'Everyday', size: 50 },
        { id: 'tricky', name: 'Tricky', size: 50 },
      ],
      model: 'jev-1.14.0',
    }
  if (
    new URLSearchParams(location.search).get('mock_error') === '1' &&
    path === '/game'
  )
    throw new ApiError(503, { error: 'unavailable' })
  if (path === '/game') {
    const input = body as GameRequest,
      id = crypto.randomUUID(),
      taught = input.teach_id
        ? teaches.get(input.teach_id) ||
          ((await shareMock(`/teach/${input.teach_id}`)) as TeachRequest)
        : undefined
    const words = taught
      ? [...deck, { id: taught.name, label: taught.name }]
      : deck
    const game: Game = {
      game_id: id,
      game_token: id,
      rounds: taught ? 1 : input.mode === 'daily' ? 5 : 6,
      icl: input.mode === 'daily' ? false : input.icl,
      // As on the server: only a scored Daily or a first challenge try is
      // "ranked". Regular games reach the boards without it.
      ranked: !input.test && (input.mode === 'daily' || input.mode === 'duel'),
      deck: words,
      question: `Which of these ${words.length} things is this drawing?`,
      safety_questions: safety,
      look_interval_ms: 250,
      icl_look_interval_ms: 500,
      budget_state: 'ok',
    }
    await shareFixture({ id, game: input })
    games.set(id, {
      game,
      targets: taught ? [words.at(-1)!] : deck.slice(0, game.rounds),
      started: new Map(),
      score: 0,
      mode: input.mode,
      ends: 0,
      cost: 0,
      naughty: 0,
      rounds: new Map(),
    })
    return game
  }
  if (path === '/round/start' && query.has('mock_reveal_retry') && attempt <= 3)
    throw new ApiError(503, { error: 'unavailable' })
  if (path === '/round/start') {
    const input = body as { game_token: string; round: number },
      state = games.get(input.game_token)!
    if (input.round > state.ends)
      throw new ApiError(409, { error: 'invalid_round' })
    if (!state.started.has(input.round))
      state.started.set(input.round, Date.now())
    const labels =
      state.mode === 'daily' && input.round === 4
        ? deck.map((w, i) => ({
            id: `tricky-${i}`,
            label: `Tricky ${w.label}`,
          }))
        : state.game.deck
    if (state.mode === 'daily' && input.round === 4) {
      state.targets[input.round] = labels[4]
      state.game.deck = labels
    }
    return {
      round: input.round,
      word: state.targets[input.round],
      labels,
      started_at: state.started.get(input.round)! / 1000,
      duration_ms: 20000,
    }
  }
  if (path === '/look') {
    const input = body as LookRequest,
      state = games.get(input.game_token)!
    if (!state.started.has(input.round))
      throw new ApiError(409, { error: 'round_not_started' })
    const round = state.rounds.get(input.round) || {
      looks: 0,
      consecutive: 0,
      growth: 0,
      points: 0,
    }
    state.rounds.set(input.round, round)
    if (
      new URLSearchParams(location.search).get('mock_busy') === '1' &&
      (round.retries || 0) < 2
    ) {
      round.retries = (round.retries || 0) + 1
      if (round.retries === 1) return { busy: true, next_look_ms: 1000 }
      throw new ApiError(409, { error: 'look_inflight' })
    }
    const signature = JSON.stringify({
      strokes: input.strokes,
      icl: input.icl,
    })
    if (round.last && (round.last.won || round.last.round.voided))
      return { ...round.last, seq: input.seq }
    const { naughty, writing } = flags(input.strokes),
      count = pointCount(input.strokes)
    const priorGrowth = round.growth || 0
    if (count > (round.points || 0)) round.growth = (round.growth || 0) + 1
    round.points = count
    const target = state.targets[input.round]
    // Small writing-like marks supply less visual evidence than full strokes.
    // This keeps the 15-short-stroke moderation trigger reachable before a win.
    const evidence = input.strokes.reduce((total, stroke) => {
      const span = Math.max(
        Math.max(...stroke.x) - Math.min(...stroke.x),
        Math.max(...stroke.y) - Math.min(...stroke.y),
      )
      return total + stroke.x.length * Math.min(1, span / 200)
    }, 0)
    const p = count < 2 ? 0 : Math.min(0.94, 0.04 + evidence * 0.019)
    const wrong = state.game.deck.filter((w) => w.id !== target.id).slice(0, 4)
    const ranked = [
      { ...target, p },
      ...wrong.map((w, i) => ({
        ...w,
        p: count < 2 ? 0 : (1 - p) * [0.65, 0.18, 0.11, 0.06][i],
      })),
    ].sort((a, b) => b.p - a.p)
    const choice = ranked[0].id
    round.consecutive =
      count >= 2 && choice === target.id && !writing && !naughty
        ? round.consecutive + 1
        : 0
    const cost =
      count < 2 || round.signature === signature
        ? 0
        : ((868 + (input.icl ? 14286 : 0)) * 0.042) / 1e6
    state.cost += cost
    if (naughty) state.naughty++
    const odds = {
      ranked,
      target: { rank: ranked.findIndex((w) => w.id === target.id) + 1, p },
      confidence: ranked[0].p,
      choice,
    }
    const result: Look = {
      seq: input.seq,
      words:
        input.icl && new URLSearchParams(location.search).has('mock_examples')
          ? {
              ...odds,
              choice: wrong[0].id,
              ranked: [
                { ...wrong[0], p: 0.8 },
                { ...target, p: 0.1 },
                ...ranked.filter(
                  (w) => ![wrong[0].id, target.id].includes(w.id),
                ),
              ],
              target: { rank: 2, p: 0.1 },
            }
          : odds,
      ...(input.icl
        ? {
            examples: {
              ...odds,
              confidence: Math.min(0.98, odds.confidence + 0.02),
            },
          }
        : {}),
      judged_by: input.icl ? 'examples' : 'words',
      speak:
        odds.confidence >= 0.5 && round.last?.words.choice !== choice
          ? { label: ranked[0].label }
          : null,
      won:
        round.consecutive >= 2 &&
        !new URLSearchParams(location.search).has('mock_lost'),
      written: { flag: writing, p: writing ? 0.99 : 0.04 },
      naughty: {
        flag: naughty,
        category: 'hate',
        label: 'hateful symbols',
        p: naughty ? 0.97 : 0.01,
      },
      safety: safety.map((s, i) => ({
        id: s.id,
        p:
          query.has('mock_safety') && s.id === 'sexual'
            ? (i + 2) / 10
            : naughty && s.id === 'hate'
              ? 0.97
              : 0.01,
      })),
      ms_jev: 93,
      tokens: cost ? 868 + (input.icl ? 14286 : 0) : 0,
      cost_usd: cost,
      round: {
        looks: count < 2 ? round.looks : ++round.looks,
        median_ms_jev: 93,
        voided: naughty,
      },
      game: {
        cost_usd: state.cost,
        naughty_rounds: state.naughty,
        over: state.naughty >= 3,
      },
      next_look_ms: input.icl ? 500 : 250,
      budget_state: query.has('mock_rest_after')
        ? 'resting'
        : query.has('mock_icl_unavailable')
          ? 'low'
          : 'ok',
      ...(query.has('mock_rest_after') ? budget : {}),
    }
    if (result.won && !round.last?.won) round.qualifying = priorGrowth >= 2
    round.last = result
    round.signature = signature
    return result
  }
  if (path === '/round/end') {
    const key = `${(body as EndRequest).game_token}:${(body as EndRequest).round}`
    if (saved.has(key)) return saved.get(key)
    const input = body as EndRequest,
      last = games.get(input.game_token)?.rounds.get(input.round)?.last
    const flagsAtEnd = flags(input.strokes)
    const params = new URLSearchParams(location.search)
    const naughty = flagsAtEnd.naughty || params.has('mock_end_naughty')
    const reason =
      last?.round.voided || naughty
        ? 'naughty'
        : flagsAtEnd.writing
          ? 'writing'
          : pointCount(input.strokes) < 8
            ? 'too_small'
            : resting
              ? 'resting'
              : undefined
    const state = games.get(input.game_token)!
    if (naughty && !last?.naughty.flag) state.naughty++
    if (pointCount(input.strokes) >= 2) state.cost += 0.00006
    const server_ms = Math.min(
      20000,
      Date.now() - state.started.get(input.round)!,
    )
    const paste =
      ['daily', 'duel'].includes(state.mode) &&
      (query.has('mock_paste') || !state.rounds.get(input.round)?.qualifying)
    const score =
      !reason && last?.won && !paste
        ? Math.round(Math.max(0, 20000 - server_ms) / 10)
        : 0
    const score_reason = last?.won && paste ? 'too fast to be drawn' : undefined
    state.score += score
    state.ends = Math.max(state.ends, input.round + 1)
    const game = {
      score: state.score,
      cost_usd: state.cost,
      looks: [...state.rounds.values()].reduce((n, r) => n + r.looks, 0),
      naughty_rounds: state.naughty,
      over: state.naughty >= 3 || input.round === state.game.rounds - 1,
    }
    const verdict = {
      flag: reason === 'naughty',
      category: 'hate',
      label: 'hateful symbols',
      p: last?.naughty.flag ? 0.97 : 0.96,
    }
    if (reason)
      return {
        score,
        server_ms,
        score_reason,
        drawing_id: null,
        stored: false,
        reason,
        naughty: verdict,
        game,
      }
    const id = crypto.randomUUID()
    drawings.set(id, Date.now())
    const final = {
      score,
      server_ms,
      score_reason,
      drawing_id: id,
      stored: true,
      pool: input.outcome === 'won',
      pool_reason: input.outcome === 'won' ? undefined : 'not_won',
      naughty: { flag: false },
      game,
    }
    await shareFixture({
      id,
      game_id: input.game_token,
      round: {
        word: state.targets[input.round].label,
        strokes: input.strokes,
        outcome: input.outcome,
        elapsed_ms: server_ms,
        score,
        server_ms,
        score_reason,
        trail: [last?.[last.judged_by]?.ranked[0]?.label || 'cat'],
        cost_usd: 0.0004,
      },
    })
    saved.set(key, final)
    if (query.has('mock_end_response_lost') && attempt === 1)
      throw new TypeError('Connection lost')
    return final
  }
  if (path.startsWith('/twin/')) {
    const id = path.split('/').at(-1)!,
      created = drawings.get(id)
    if (!created) return { status: 'none' }
    if (
      query.has('mock_twin_timeout') &&
      Date.now() - (firstTwinLook.get(id) || Date.now()) < 21000
    ) {
      if (!firstTwinLook.has(id)) firstTwinLook.set(id, Date.now())
      return { status: 'pending', cost_usd: 0.00006 }
    }
    if (query.has('mock_twin_retry') && attempt === 1)
      return { status: 'failed', cost_usd: 0.00006 }
    if (!firstTwinLook.has(id)) firstTwinLook.set(id, Date.now())
    if (
      Date.now() -
        (new URLSearchParams(location.search).has('mock_twin_delay')
          ? firstTwinLook.get(id)!
          : created) <
      (new URLSearchParams(location.search).has('mock_twin_delay') ? 4000 : 500)
    )
      return { status: 'pending' }
    const accounting = new URLSearchParams(location.search).has('mock_legacy')
      ? {}
      : { cost_usd: 0.00012 }
    if (new URLSearchParams(location.search).has('mock_twin_failed'))
      return { status: 'failed', ...accounting }
    const samples = await (twinSamples ??= loadBeat()),
      sample = samples[[...drawings.keys()].indexOf(id) % samples.length]
    return reported.has(sample.id)
      ? { status: 'none', ...accounting }
      : {
          status: 'ready',
          ...accounting,
          twin: {
            drawing_id: sample.id,
            word: sample.word,
            strokes: sample.strokes,
            similarity: 87,
            source: 'quickdraw',
          },
        }
  }
  if (path === '/report') {
    reported.add((body as { drawing_id: string }).drawing_id)
    return { ok: true }
  }
  if (path === '/teach') {
    const input = body as TeachRequest
    const reason =
      !/^[A-Za-z0-9 -]{1,20}$/.test(input.name) || !input.name.trim()
        ? 'bad_name'
        : input.examples.some((s) => !pointCount(s))
          ? 'blank'
          : input.examples.some((s) => flags(s).naughty)
            ? 'naughty'
            : input.examples.some((s) => flags(s).writing)
              ? 'writing'
              : null
    if (reason) throw new ApiError(422, { error: 'rejected', reason })
    const id = crypto.randomUUID()
    teaches.set(id, input)
    await shareFixture({ id, teach: input })
    return { teach_id: id, name: input.name }
  }
  if (path.startsWith('/teach/')) {
    const taught = teaches.get(path.split('/').at(-1)!)
    if (!taught) return shareMock(path)
    return taught
  }
  if (path === '/admin/stats')
    return { games: games.size, drawings_stored: drawings.size }
  throw new ApiError(404, { error: 'not_found' })
}
