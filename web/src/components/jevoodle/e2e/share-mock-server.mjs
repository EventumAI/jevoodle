import { beatMock } from './beat-mock.mjs'
import { competitionMock } from './competition-mock.mjs'
// Local temporary data for mock play and browser tests.
import http from 'node:http'
import { readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
export function startShareMock(port = 3101) {
  const sketches = JSON.parse(
    readFileSync('public/jevoodle/beat/apple.json', 'utf8'),
  ).drawings
  const sketch = sketches[0]
  const outline = [
    [420, 160],
    [580, 160],
    [580, 330],
    [710, 330],
    [710, 620],
    [500, 850],
    [290, 620],
    [290, 330],
    [420, 330],
    [420, 160],
  ]
  const example = (offset = 0) => [
    {
      x: outline.map(([x], i) => x + offset * Math.sin(i)),
      y: outline.map(([, y], i) => y + offset * Math.cos(i)),
      t: outline.map((_, i) => i * 270),
    },
  ]
  const examples = [example(-15), example(0), example(18)]
  const taughtRound = {
    word: 'dreidel',
    outcome: 'won',
    elapsed_ms: 2400,
    trail: ['vase', 'dreidel'],
    strokes: example(10),
    cost_usd: 0.0004,
  }
  const gameWords = ['apple', 'bicycle', 'cat', 'fish', 'flower', 'guitar']
  const base = {
    word: 'apple',
    outcome: 'won',
    elapsed_ms: 2400,
    trail: ['cat', 'apple'],
    strokes: sketch.strokes,
    cost_usd: 0.0004,
  }
  const shares = new Map(),
    requests = new Map(),
    teachings = new Map([['mock-lesson', { name: 'dreidel', examples }]])
  const games = new Map(),
    drawings = new Map(),
    events = [],
    calls = []
  for (const kind of ['doodle', 'game', 'teach', 'challenge', 'beat']) {
    const data =
      kind === 'game'
        ? {
            kind,
            rounds: gameWords.map((word, i) => ({
              ...base,
              word,
              trail: i === 5 ? ['cello', 'violin'] : ['cat', word],
              strokes: JSON.parse(
                readFileSync(`public/jevoodle/beat/${word}.json`, 'utf8'),
              ).drawings[0].strokes,
              elapsed_ms: 1800 + i * 650,
              outcome: i === 5 ? 'timeout' : 'won',
            })),
            cost_usd: 0.0024,
          }
        : kind === 'teach'
          ? {
              kind,
              name: 'dreidel',
              teach_id: 'mock-lesson',
              examples,
              test: { ...taughtRound, word: undefined },
            }
          : kind === 'challenge'
            ? {
                kind,
                ...taughtRound,
                word: 'dreidel',
                name: 'dreidel',
                teach_id: 'mock-lesson',
                examples,
              }
            : kind === 'beat'
              ? {
                  kind,
                  beat: {
                    sketch_id: sketch.id,
                    word: 'apple',
                    player_ms: 2100,
                    jev_ms: 3000,
                    player_correct: true,
                  },
                }
              : { kind, ...base }
    shares.set(kind.padEnd(10, '_'), data)
  }
  shares.set('teachmiss_', {
    kind: 'teach',
    name: 'Captain Marshmallow',
    teach_id: 'mock-lesson',
    examples,
    test: {
      ...taughtRound,
      word: undefined,
      outcome: 'timeout',
      elapsed_ms: 20000,
      trail: ['vase', 'guitar', 'violin'],
      cost_usd: undefined,
    },
  })
  shares.set('dailypast_', {
    kind: 'daily',
    day: '2026-12-10',
    number: 1,
    grid: '🟩🟨🟧🟥🟩',
    score: 6240,
    solved: 4,
    rank: 37,
    streak: 2,
    rounds: [
      {
        word: 'apple',
        outcome: 'won',
        server_ms: 3200,
        score: 1680,
        strokes: sketch.strokes,
      },
    ],
  })
  shares.set('voidgame__', {
    kind: 'game',
    rounds: [
      base,
      { word: 'cat', outcome: 'voided', elapsed_ms: 2500, trail: [] },
    ],
  })
  const competition = competitionMock({ games, drawings, shares, base })
  const beat = beatMock({ competition })
  const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', 'http://localhost:4310')
    res.setHeader('Access-Control-Allow-Headers', 'content-type')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    if (req.method === 'OPTIONS') {
      res.writeHead(204).end()
      return
    }
    let raw = ''
    for await (const chunk of req) raw += chunk
    const body = raw ? JSON.parse(raw) : undefined,
      url = new URL(req.url, 'http://localhost'),
      parts = url.pathname.split('/').filter(Boolean)
    const reply = (data, status = 200) => {
      res.writeHead(status, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      })
      res.end(JSON.stringify(data))
    }
    if (beat.handle({ url, body, method: req.method, reply, res })) return
    if (url.pathname === '/_fixtures') {
      if (body.teach) teachings.set(body.id, body.teach)
      if (body.game) games.set(body.id, { ...body.game, rounds: [] })
      if (body.round) {
        const game = games.get(body.game_id)
        drawings.set(body.id, {
          ...body.round,
          game_id: body.game_id,
          teach_id: game?.teach_id,
          mode: game?.mode,
        })
        if (game && !game.rounds.includes(body.id)) game.rounds.push(body.id)
        if (game?.rounds.length === 6 && !game.finished_at)
          game.finished_at = new Date().toISOString()
      }
      return reply({ ok: true })
    }
    if (url.pathname === '/_observed') return reply({ calls, events })
    if (parts[1] === 'teach') {
      const taught = teachings.get(parts[2])
      return taught ? reply(taught) : reply({ error: 'teach_not_found' }, 404)
    }
    if (competition.handle({ url, parts, body, method: req.method, reply }))
      return
    if (parts[1] !== 'share') return reply({ error: 'not_found' }, 404)
    if (req.method === 'POST' && parts.length === 2) {
      calls.push(body)
      const reason = url.searchParams.get('refuse')
      if (reason)
        return reply(
          {
            error: 'not_shareable',
            reason,
            message:
              reason === 'safety'
                ? 'Jev would rather keep this one between us.'
                : `Cannot share: ${reason}.`,
          },
          422,
        )
      if (url.searchParams.has('slow'))
        await new Promise((r) => setTimeout(r, 1500))
      const key = JSON.stringify(body)
      if (requests.has(key)) return reply(requests.get(key))
      const r = drawings.get(body.drawing_id),
        game = games.get(body.game_id),
        taught = teachings.get(body.teach_id || r?.teach_id)
      let data = competition.share(body)
      const clean = (r) => ({
        word: r.word,
        outcome: r.outcome,
        elapsed_ms: r.elapsed_ms,
        trail: r.trail,
        strokes: r.strokes,
        cost_usd: r.cost_usd,
      })
      if (body.kind === 'beat') {
        data = body.beat_game_id
          ? beat.share(body)
          : { kind: 'beat', beat: body.beat }
        if (data.reason)
          return reply(
            {
              error: 'not_shareable',
              reason: data.reason,
              message: 'This game cannot be shared.',
            },
            422,
          )
      } else if (body.kind === 'game' && game)
        data = {
          kind: 'game',
          rounds: game.rounds.map((id) => clean(drawings.get(id))),
        }
      else if (r && body.kind === 'doodle')
        data = { kind: 'doodle', ...clean(r) }
      else if (r && taught) {
        data = {
          kind: body.kind,
          name: taught.name,
          teach_id: body.teach_id || r.teach_id,
          examples: taught.examples,
          ...(body.kind === 'teach' ? { test: clean(r) } : clean(r)),
        }
      }
      if (!data)
        return reply(
          {
            error: 'not_shareable',
            reason: 'not_found',
            message: 'That drawing was not found.',
          },
          422,
        )
      const id = randomBytes(8).toString('base64url').slice(0, 10),
        created = { share_id: id, kind: body.kind }
      shares.set(id, data)
      requests.set(key, created)
      return reply(created)
    }
    const id = parts[2],
      data = shares.get(id)
    if (!data) return reply({ error: 'share_not_found' }, 404)
    if (parts[3] === 'report') {
      shares.delete(id)
      res.writeHead(204).end()
      return
    }
    if (parts[3] === 'event') {
      events.push({ id, ...body })
      res.writeHead(204).end()
      return
    }
    return reply(data)
  })
  return new Promise((resolve) =>
    server.listen(port, '127.0.0.1', () => resolve(server)),
  )
}
