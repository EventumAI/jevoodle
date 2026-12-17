import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
export function beatMock({ competition }) {
  const games = new Map(),
    calls = []
  const words = ['apple', 'bicycle', 'cat', 'fish', 'flower', 'guitar']
  const pool = words.map((word) => {
    const data = JSON.parse(
      readFileSync(`public/jevoodle/beat/${word}.json`, 'utf8'),
    )
    return data.drawings.flatMap((s) => {
      const look = s.timeline.find(
        (l, i, all) =>
          l.top3[0]?.id === s.word_id &&
          l.confidence >= 0.5 &&
          all[i + 1]?.top3[0]?.id === s.word_id,
      )
      return look && s.timeline.at(-1).top3[0]?.id === s.word_id
        ? [{ ...s, label: s.word, jev_ms: look.t }]
        : []
    })[0]
  })
  const today = () =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Chicago',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date())
  const key = (g) => [
    -g.summary.score,
    -g.summary.margin_ms,
    g.finishedAt,
    g.created,
    g.id,
  ]
  const compare = (a, b) => {
    const x = key(a),
      y = key(b)
    for (let i = 0; i < x.length; i++) {
      if (x[i] < y[i]) return -1
      if (x[i] > y[i]) return 1
    }
    return 0
  }
  function board(period, client, day = today()) {
    const best = new Map()
    for (const g of games.values()) {
      if (!g.summary || g.test || (period === 'daily' && g.day !== day))
        continue
      if (!best.has(g.client) || compare(g, best.get(g.client)) < 0)
        best.set(g.client, g)
    }
    const entries = [...best.values()].sort(compare).map((g, i) => ({
      rank: i + 1,
      player_hash: competition.hash(g.client),
      name: competition.name(g.client),
      named: competition.named(g.client),
      beats: g.summary.beats,
      correct: g.summary.correct,
      wrong: g.summary.wrong,
      score: g.summary.score,
      rounds: 6,
      margin_ms: g.summary.margin_ms,
    }))
    return {
      ...(period === 'daily' ? { day, number: 1 } : { since: '2026-12-10' }),
      players: entries.length,
      entries: entries.slice(0, 100),
      you:
        entries.find((e) => e.player_hash === competition.hash(client)) || null,
    }
  }
  function summary(g) {
    return {
      ...g.summary,
      daily_rank: g.test
        ? null
        : (board('daily', g.client, g.day).you?.rank ?? null),
      alltime_rank: g.test
        ? null
        : (board('alltime', g.client).you?.rank ?? null),
    }
  }
  function share(body) {
    const g = games.get(body.beat_game_id)
    if (!g) return { reason: 'not_found' }
    if (g.client !== body.client_id) return { reason: 'not_owner' }
    if (!g.summary) return { reason: 'not_finished' }
    const results = g.rounds.map((r) => r.result)
    const best = results.reduce(
      (idx, r, i) => (r.margin_ms > results[idx].margin_ms ? i : idx),
      0,
    )
    return {
      kind: 'beat',
      verified: true,
      beats: g.summary.beats,
      wrong: g.summary.wrong,
      score: g.summary.score,
      rounds: 6,
      margin_ms: g.summary.margin_ms,
      results: results.map(
        ({ word_id, label, correct, player_ms, jev_ms }) => ({
          word_id,
          label,
          correct,
          player_ms,
          jev_ms,
        }),
      ),
      strokes: pool[best].strokes,
    }
  }
  function handle({ url, body, method, reply, res }) {
    const path = url.pathname
    if (path === '/_beat-observed') {
      reply({ calls })
      return true
    }
    if (path === '/_competition-reset') {
      games.clear()
      calls.length = 0
      return false
    }
    if (
      !path.startsWith('/v1/beat') &&
      !path.startsWith('/v1/leaderboard/beat/')
    )
      return false
    calls.push({ path: path + url.search, body, at: Date.now() })
    const fail = (status, error) => {
      reply({ error, message: error }, status)
      return true
    }
    if (path.startsWith('/v1/leaderboard/beat/')) {
      const day = url.searchParams.get('day') || today()
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
        !Number.isFinite(Date.parse(day)) ||
        new Date(day).toISOString().slice(0, 10) !== day
      )
        return fail(422, 'invalid_day')
      if (day < '2026-12-10' || day > today())
        return fail(404, 'daily_not_found')
      reply(
        board(path.split('/').at(-1), url.searchParams.get('client_id'), day),
      )
      return true
    }
    const client =
      method === 'POST' ? body?.client_id : url.searchParams.get('client_id')
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(client || ''))
      return fail(422, 'invalid_request')
    if (path === '/v1/beat' && method === 'POST') {
      const scenario = url.searchParams.get('scenario')
      if (
        scenario === 'busy' ||
        [...games.values()].filter((g) => !g.summary).length >= 5000
      )
        return fail(503, 'busy')
      const id = randomUUID()
      games.set(id, {
        id,
        client,
        test: !!body.test,
        created: Date.now(),
        touched: Date.now(),
        rounds: Array(6).fill(null),
        scenario,
      })
      reply({ game_id: id, rounds: 6 })
      return true
    }
    const parts = path.split('/'),
      id = parts[3],
      g = games.get(id)
    if (!g) return fail(404, 'game_not_found')
    if (g.client !== client) return fail(403, 'not_owner')
    if (!g.summary && Date.now() - g.touched >= 1800000) {
      games.delete(id)
      return fail(410, 'game_expired')
    }
    if (parts.length === 4 && method === 'GET') {
      g.touched = Date.now()
      reply({
        game_id: id,
        rounds: g.rounds.map((r) => r?.result || null),
        finished: !!g.summary,
        ...(g.summary ? { summary: summary(g) } : {}),
      })
      return true
    }
    const i = Number(parts[5]),
      action = parts[6]
    if (!Number.isInteger(i) || i < 0 || i > 5)
      return fail(422, 'invalid_round')
    if (i && !g.rounds[i - 1]?.result) return fail(409, 'round_out_of_order')
    if (g.scenario === 'missing' && action === 'buzz') {
      games.delete(id)
      return fail(404, 'game_not_found')
    }
    if (g.scenario === 'expired' && action === 'buzz') {
      games.delete(id)
      return fail(410, 'game_expired')
    }
    const s = pool[i]
    let r = g.rounds[i]
    if (action === 'start') {
      if (r) return fail(409, 'round_already_started')
      r = { started: Date.now() }
      g.rounds[i] = r
      g.touched = Date.now()
      reply({
        strokes: s.strokes.map((stroke) => ({
          x: stroke.x.map((x) => Math.round((x * 1.05 + 10) * 10) / 10),
          y: stroke.y.map((y) => Math.round((y * 1.05 - 10) * 10) / 10),
          t: stroke.t,
        })),
        options: s.options,
        duration_ms: s.duration_ms,
      })
      return true
    }
    if (!r) return fail(409, 'round_not_started')
    const elapsed = Date.now() - r.started
    if (action === 'looks') {
      let since = Number(url.searchParams.get('since') ?? -1)
      if (!Number.isFinite(since) || since < -1)
        return fail(422, 'invalid_request')
      g.touched = Date.now()
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'X-Accel-Buffering': 'no',
      })
      res.flushHeaders()
      const send = () => {
        if (
          r.buzzed !== undefined ||
          r.result ||
          Date.now() - r.started >= s.duration_ms + 4000
        ) {
          clearInterval(timer)
          res.end()
          return
        }
        for (const l of s.timeline) {
          if (
            l.t > since &&
            Date.now() - r.started >= l.t - (g.scenario === 'early' ? 200 : 0)
          ) {
            const { t, top3, confidence } = l
            res.write(
              `event: look\ndata: ${JSON.stringify({ t, top3, confidence, choice: top3[0]?.id || '' })}\n\n`,
            )
            since = t
            if (g.scenario === 'drop' && !r.dropped) {
              r.dropped = true
              clearInterval(timer)
              res.end()
              return
            }
          }
        }
      }
      const timer = setInterval(send, 20)
      res.on('close', () => clearInterval(timer))
      send()
      return true
    }
    if (action === 'buzz') {
      if (r.result) return fail(409, 'round_answered')
      if (r.buzzed !== undefined) return fail(409, 'already_buzzed')
      if (elapsed >= s.duration_ms + 4000) return fail(409, 'round_closed')
      if (
        typeof body.shown_ms !== 'number' ||
        !Number.isFinite(body.shown_ms) ||
        body.shown_ms < 0
      )
        return fail(422, 'invalid_request')
      r.buzzed = Date.now()
      r.player_ms = Math.max(0, elapsed - 750, Math.min(body.shown_ms, elapsed))
      g.touched = Date.now()
      reply({ player_ms: r.player_ms })
      return true
    }
    if (action === 'answer') {
      if (
        !Object.hasOwn(body, 'option_id') ||
        (body.option_id !== null &&
          (typeof body.option_id !== 'string' || body.option_id.length > 128))
      )
        return fail(422, 'invalid_request')
      if (!r.result) {
        const correct =
          body.option_id === s.word_id &&
          r.buzzed !== undefined &&
          Date.now() - r.buzzed <= 5000
        const beat = correct && r.player_ms < s.jev_ms
        r.result = {
          word_id: s.word_id,
          label: s.label,
          correct,
          player_ms: correct ? r.player_ms : null,
          jev_ms: s.jev_ms,
          beat,
          margin_ms: beat ? s.jev_ms - r.player_ms : 0,
          timeline: s.timeline,
        }
        if (i === 5) {
          g.finishedAt = Date.now()
          g.day = today()
          const beats = g.rounds.filter((v) => v.result.beat).length
          // Same rule as the server: a tap followed by a miss is a wrong pick.
          const wrong = g.rounds.filter(
            (v) => v.buzzed !== undefined && !v.result.correct,
          ).length
          g.summary = {
            beats,
            correct: g.rounds.filter((v) => v.result.correct).length,
            wrong,
            score: beats - wrong,
            margin_ms: g.rounds.reduce((n, v) => n + v.result.margin_ms, 0),
          }
        }
      }
      g.touched = Date.now()
      reply({ ...r.result, ...(i === 5 ? { summary: summary(g) } : {}) })
      return true
    }
    return fail(404, 'not_found')
  }
  return { handle, share }
}
