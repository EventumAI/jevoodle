export function competitionMock({ games, drawings, base }) {
  const names = new Map(),
    changes = new Map(),
    hidden = new Set(),
    challenges = new Map()
  const demoRows = [
    'bicycle',
    'cat',
    'giraffe',
    'umbrella',
    'star',
    'house',
  ].map((word, i) => ({
    word,
    outcome: i === 5 ? 'timeout' : 'won',
    server_ms: 3200 + i * 400,
    score: i === 5 ? 0 : 1680 - i * 40,
    strokes: base.strokes,
  }))
  challenges.set('friend____', {
    client_id: 'fixture-creator',
    score: 8000,
    solved: 5,
    deck: 'everyday',
    icl: false,
    rows: demoRows,
  })
  challenges.set('examples__', { ...challenges.get('friend____'), icl: true })
  const rounds = (g) =>
    (g?.rounds || []).map((id) => drawings.get(id)).filter(Boolean)
  const score = (rows) => rows.reduce((n, r) => n + (r.score || 0), 0)
  const result = (g) => {
    const r = rounds(g)
    return {
      rounds: r,
      score: score(r),
      solved: r.filter((v) => v.outcome === 'won').length,
      finished: r.length === 5,
      rank: 37,
    }
  }
  const hash = (id) =>
    'a'.repeat(32) + (id || '').replace(/-/g, '').padEnd(32, '0').slice(0, 32)
  const madeUp = (id) =>
    id === 'fixture-creator' ? 'Sunny Otter' : 'Electric Badger'
  const named = (id) =>
    !hidden.has(hash(id)) && (names.has(id) || id === 'fixture-creator')
  const name = (id) =>
    hidden.has(hash(id))
      ? madeUp(id)
      : names.get(id) || (id === 'fixture-creator' ? 'Maya' : madeUp(id))
  const daily = (client) =>
    [...games.values()]
      .filter((g) => g.mode === 'daily' && g.client_id === client && !g.test)
      .at(-1)
  const counted = (client) => {
    const seenChallenges = new Set()
    return [...games.values()].filter((g) => {
      if (g.client_id !== client || g.test || g.teach_id) return false
      if (g.mode === 'duel') {
        if (seenChallenges.has(g.challenge_id)) return false
        seenChallenges.add(g.challenge_id)
      }
      return (
        ['classic', 'daily', 'duel'].includes(g.mode) && score(rounds(g)) > 0
      )
    })
  }
  const entry = (client, g, rank = 1) => ({
    entry_id: g?.mode === 'daily' ? 'entry-you' : null,
    player_hash: hash(client),
    rank,
    name: name(client),
    named: named(client),
    score: score(rounds(g)),
    solved: rounds(g).filter((r) => r.outcome === 'won').length,
    words: g?.mode === 'daily' ? 5 : 6,
    mode: g?.mode || 'classic',
  })
  const entries = [
    {
      entry_id: 'entry-maya',
      player_hash: 'b'.repeat(64),
      rank: 1,
      name: 'Maya',
      named: true,
      score: 8100,
      solved: 5,
      words: 5,
      mode: 'daily',
    },
    {
      entry_id: null,
      player_hash: 'c'.repeat(64),
      rank: 2,
      name: 'Noah',
      named: true,
      score: 7560,
      solved: 4,
      words: 6,
      mode: 'classic',
    },
    {
      entry_id: null,
      player_hash: 'd'.repeat(64),
      rank: 3,
      name: 'Cosmic Koala',
      named: false,
      score: 6000,
      solved: 3,
      words: 6,
      mode: 'duel',
    },
  ]
  const challengeData = (id, client) => {
    const c = challenges.get(id)
    if (!c) return null
    const g = [...games.values()]
        .filter(
          (g) =>
            g.mode === 'duel' &&
            g.challenge_id === id &&
            g.client_id === client,
        )
        .at(0),
      own = rounds(g),
      creator = client === c.client_id,
      finished = own.length === 6 || creator
    const boardEntries = c.test
      ? []
      : [
          {
            ...entry(c.client_id, undefined, 1),
            name: name(c.client_id),
            score: c.score,
            solved: c.solved,
            creator: true,
          },
          ...(g && !creator
            ? [
                {
                  ...entry(client, g, 2),
                  name: name(client),
                  score: score(own),
                  solved: own.filter((r) => r.outcome === 'won').length,
                },
              ]
            : []),
        ]
          .sort((a, b) => b.score - a.score)
          .map((e, i) => ({ ...e, rank: i + 1 }))
    return {
      creator: name(c.client_id),
      rounds: 6,
      deck: c.deck,
      icl: c.icl,
      score: c.score,
      solved: c.solved,
      players: boardEntries.length,
      entries: boardEntries,
      you: boardEntries.find((e) => e.player_hash === hash(client)) || null,
      played: !!g || creator,
      ...(finished
        ? {
            compare: c.rows.map((r, i) => ({
              word: r.word,
              creator: r,
              you: own[i] || r,
            })),
          }
        : {}),
    }
  }
  return {
    hash,
    name,
    named,
    challengeData,
    share(body) {
      const g = games.get(body.game_id)
      if (!g) return null
      if (body.kind === 'daily') {
        const r = result(g)
        return {
          kind: 'daily',
          day: '2026-12-11',
          number: 1,
          grid: r.rounds
            .map((r) =>
              r.outcome !== 'won'
                ? '🟥'
                : r.server_ms < 5000
                  ? '🟩'
                  : r.server_ms <= 12000
                    ? '🟨'
                    : '🟧',
            )
            .join(''),
          score: r.score,
          solved: r.solved,
          rank: g.test ? null : 37,
          streak: g.test ? 0 : 1,
        }
      }
      if (body.kind === 'duel') {
        const d = challengeData(g.challenge_id, g.client_id)
        return {
          kind: 'duel',
          challenge_id: g.challenge_id,
          name: name(g.client_id),
          creator: d.creator,
          score: score(rounds(g)),
          creator_score: d.score,
          compare: d.compare,
        }
      }
      return null
    },
    handle({ url, parts, body, method, reply }) {
      const client = url.searchParams.get('client_id'),
        p = url.pathname
      if (p === '/_competition-reset') {
        names.clear()
        changes.clear()
        hidden.clear()
        reply({ ok: true })
        return true
      }
      if (p === '/v1/challenges' && method === 'GET') {
        const activity = [...challenges]
          .flatMap(([id, c]) => {
            if (c.client_id !== client) return []
            const first = new Map()
            for (const g of games.values()) {
              if (
                g.mode === 'duel' &&
                g.challenge_id === id &&
                g.client_id !== client &&
                !first.has(g.client_id)
              )
                first.set(g.client_id, g)
            }
            const finished = [...first.values()].filter(
              (g) => rounds(g).length === 6,
            )
            if (!finished.length) return []
            const best = finished
              .slice()
              .sort((a, b) => score(rounds(b)) - score(rounds(a)))[0]
            return [
              {
                challenge_id: id,
                score: c.score,
                friends: finished.length,
                best: {
                  name: name(best.client_id),
                  score: score(rounds(best)),
                },
                latest_at: finished
                  .map((g) => g.finished_at)
                  .sort()
                  .at(-1),
              },
            ]
          })
          .sort((a, b) => Date.parse(b.latest_at) - Date.parse(a.latest_at))
        reply({ challenges: activity })
        return true
      }
      if (p === '/v1/daily') {
        if (!client) {
          reply(
            {
              detail: [
                {
                  loc: ['query', 'client_id'],
                  msg: 'Field required',
                  type: 'missing',
                },
              ],
            },
            422,
          )
          return true
        }
        const g = daily(client)
        reply({
          day: '2026-12-11',
          number: 1,
          words: 5,
          resets_at: '2026-12-12T00:00:00-06:00',
          played: !!g,
          result: g ? result(g) : null,
          streak: g && rounds(g).length === 5 ? 1 : 0,
        })
        return true
      }
      if (p === '/v1/player') {
        reply({
          name: name(client),
          named: named(client),
          streak: 0,
          days: 0,
          best: 0,
        })
        return true
      }
      if (p === '/v1/player/name') {
        const n = body.name.trim()
        const changeKey = `${body.client_id}:${new Date().toISOString().slice(0, 10)}`
        if (n === 'bad')
          reply(
            {
              error: 'rejected',
              reason: 'naughty',
              message: 'STOP BEING SO NAUGHTY!',
            },
            422,
          )
        else if (n === 'hmm' || n === 'x.com')
          reply(
            {
              error: 'rejected',
              reason: n === 'hmm' ? 'unsure' : 'contact',
              message:
                n === 'hmm'
                  ? "Jev isn't sure about that name. Try another."
                  : 'No links, phone numbers or adverts, please.',
            },
            422,
          )
        else if (
          n.length < 2 ||
          n.length > 20 ||
          !/^[\p{L}\p{M}\p{Nd} '_\-.]+$/u.test(n)
        )
          reply(
            {
              error: 'rejected',
              reason: 'bad_name',
              message:
                'Use 2 to 20 letters, digits, spaces, hyphens, underscores, apostrophes or periods.',
            },
            422,
          )
        else if ((changes.get(changeKey) || 0) >= 3)
          reply(
            {
              error: 'rejected',
              reason: 'limit',
              message: 'You can change your name three times a day.',
            },
            422,
          )
        else {
          names.set(body.client_id, n)
          changes.set(changeKey, (changes.get(changeKey) || 0) + 1)
          hidden.delete(hash(body.client_id))
          reply({ name: n, named: true })
        }
        return true
      }
      if (parts[1] === 'player' && parts[3] === 'report') {
        hidden.add(parts[2])
        reply({ ok: true })
        return true
      }
      if (p === '/v1/leaderboard/daily' || p === '/v1/leaderboard/alltime') {
        const best = counted(client).sort(
          (a, b) => score(rounds(b)) - score(rounds(a)),
        )[0]
        const rows = [
          ...entries.map((e) => ({
            ...e,
            name: hidden.has(e.player_hash)
              ? e.name === 'Maya'
                ? 'Sunny Otter'
                : 'Dancing Fox'
              : e.name,
            named: !hidden.has(e.player_hash) && e.named,
            entry_id: hidden.has(e.player_hash) ? null : e.entry_id,
          })),
          ...(best ? [entry(client, best)] : []),
        ]
          .sort((a, b) => b.score - a.score)
          .map((e, i) => ({ ...e, rank: i + 1 }))
        reply({
          ...(p.endsWith('/daily')
            ? { day: '2026-12-11', number: 1 }
            : { since: '2026-12-11' }),
          players: rows.length,
          entries: rows,
          you: rows.find((e) => e.player_hash === hash(client)) || null,
        })
        return true
      }
      if (parts[1] === 'leaderboard' && parts[3] === 'entry') {
        if (!daily(client) || rounds(daily(client)).length < 5)
          reply({ error: 'not_yet' }, 403)
        else reply({ rounds: demoRows.slice(0, 5) })
        return true
      }
      if (p === '/v1/challenge' && method === 'POST') {
        const g = games.get(body.game_id)
        if (!g || rounds(g).length !== 6) {
          reply({ error: 'not_finished' }, 409)
          return true
        }
        let id = [...challenges].find(
          ([, c]) => c.game_id === body.game_id,
        )?.[0]
        if (!id) {
          id = 'c' + String(challenges.size).padStart(9, '0')
          const r = rounds(g)
          challenges.set(id, {
            game_id: body.game_id,
            client_id: body.client_id,
            deck: g.deck,
            icl: g.icl,
            score: score(r),
            solved: r.filter((v) => v.outcome === 'won').length,
            rows: r,
            test: g.test,
          })
        }
        reply({ challenge_id: id })
        return true
      }
      if (parts[1] === 'challenge') {
        if (parts[3] === 'report') {
          challenges.delete(parts[2])
          reply({ ok: true })
        } else {
          const d = challengeData(parts[2], client)
          reply(d || { error: 'challenge_not_found' }, d ? 200 : 404)
        }
        return true
      }
      return false
    },
  }
}
