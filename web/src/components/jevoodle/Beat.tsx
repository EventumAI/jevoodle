'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/jevoodle/local/Button'
import { loadBeat, buzzTime, type BeatSketch } from './beat-data'
import { clientId, type Stroke } from './api'
import {
  beatApi,
  watchBeat,
  beatTime,
  type BeatAnswer,
  type BeatLook,
  type BeatStart,
  type BeatSummary,
  beatScore,
} from './beat-api'
import { BeatResultBoards } from './BeatBoards'
import type { Card } from './card-data'
import { fromPublicCard } from './card-data'
import { partial } from './strokes'
import { reveal } from './sharing'
import { Sketch } from './Drawing'
import { Odds } from './Odds'
import { DatasetCredit } from './Results'
import { ShareCard } from './ShareCard'
type BeatResult = {
  sketch: BeatSketch
  player: number | null
  jev: number | null
  correct: boolean
  beat?: boolean
}
export function Beat({ onHome }: { onHome: () => void }) {
  const [attempt, setAttempt] = useState(0)
  return (
    <BeatGameView
      key={attempt}
      onHome={onHome}
      onNew={() => {
        try {
          sessionStorage.removeItem('jevoodle.beat')
        } catch {}
        setAttempt((n) => n + 1)
      }}
    />
  )
}
function BeatGameView({
  onHome,
  onNew,
}: {
  onHome: () => void
  onNew: () => void
}) {
  const [sketches, setSketches] = useState<BeatSketch[]>([]),
    [error, setError] = useState(''),
    [round, setRound] = useState(0),
    [phase, setPhase] = useState<
      | 'ready'
      | 'replay'
      | 'choose'
      | 'result'
      | 'summary'
      | 'loading'
      | 'settling'
      | 'interrupted'
    >('loading'),
    [time, setTime] = useState(0),
    [seconds, setSeconds] = useState(4),
    [results, setResults] = useState<BeatResult[]>([])
  const [gameId, setGameId] = useState<string>(),
    [local, setLocal] = useState(false)
  const [current, setCurrent] = useState<BeatStart>(),
    [looks, setLooks] = useState<BeatLook[]>([])
  const [summary, setSummary] = useState<BeatSummary>()
  const stopStream = useRef<(() => void) | undefined>(undefined)
  const tap = useRef<Promise<unknown> | undefined>(undefined)
  const live = useRef(true)
  const saved = useRef<
    | {
        game_id: string
        client_id: string
        started?: number
        finished?: boolean
        strokes: Stroke[][]
      }
    | undefined
  >(undefined)
  function persist() {
    try {
      sessionStorage.setItem('jevoodle.beat', JSON.stringify(saved.current))
    } catch {
      /* Play still works when browser storage is disabled. */
    }
  }
  function forget() {
    try {
      sessionStorage.removeItem('jevoodle.beat')
    } catch {
      /* Nothing was saved. */
    }
  }
  function interrupt() {
    stopStream.current?.()
    if (live.current) setPhase('interrupted')
  }
  function settled(result: BeatAnswer, strokes: Stroke[]): BeatResult {
    return {
      sketch: {
        id: '',
        word: result.word_id,
        label: result.label,
        strokes,
        options: [],
        timeline: result.timeline.map((l) => ({
          ms: l.t,
          odds: {
            ranked: l.top3,
            target: { rank: l.target_rank || 0, p: l.target_p || 0 },
            confidence: l.confidence,
            choice: l.top3[0]?.id || '',
          },
        })),
      },
      player: result.player_ms,
      jev: result.jev_ms,
      correct: result.correct,
      beat: result.beat,
    }
  }
  const root = useRef<HTMLElement>(null)
  useEffect(() => {
    const selector =
      phase === 'choose'
        ? '[data-beat-answer]'
        : phase === 'replay'
          ? '[data-buzz]'
          : phase === 'result'
            ? '[data-beat-next]'
            : 'h2'
    const target = root.current?.querySelector<HTMLElement>(selector)
    target?.setAttribute(
      'tabindex',
      phase === 'ready' || phase === 'summary' ? '-1' : '0',
    )
    target?.focus({ preventScroll: true })
  }, [phase, round, sketches])
  const clock = useRef({
    start: 0,
    buzz: 0,
    chooseDeadline: 0,
    answered: false,
  })
  useEffect(() => {
    live.current = true
    const controller = new AbortController()
    async function open() {
      let previous: typeof saved.current
      try {
        previous = JSON.parse(sessionStorage.getItem('jevoodle.beat') || 'null')
      } catch {
        /* No saved game. */
      }
      if (previous?.client_id === clientId()) {
        saved.current = previous
        setGameId(previous.game_id)
        try {
          let state = await beatApi.get(previous.game_id)
          if (
            !state.finished &&
            previous.started !== undefined &&
            !state.rounds[previous.started]
          ) {
            await beatApi.answer(previous.game_id, previous.started, null)
            state = await beatApi.get(previous.game_id)
          }
          if (!live.current) return
          setResults(
            state.rounds.flatMap((r, i) =>
              r ? [settled(r, previous!.strokes[i] || [])] : [],
            ),
          )
          setSummary(state.summary)
          if (state.finished) saved.current!.finished = true
          const next = state.rounds.findIndex((r) => !r)
          setRound(next < 0 ? 5 : next)
          setPhase(state.finished ? 'summary' : 'ready')
        } catch {
          interrupt()
        }
        return
      }
      try {
        const game = await beatApi.create(controller.signal)
        if (!live.current) return
        saved.current = {
          game_id: game.game_id,
          client_id: clientId(),
          strokes: [],
        }
        persist()
        setGameId(game.game_id)
        setPhase('ready')
      } catch {
        if (controller.signal.aborted) return
        setLocal(true)
        try {
          const data = await loadBeat(controller.signal)
          if (live.current) {
            setSketches(data)
            setPhase('ready')
          }
        } catch {
          if (!controller.signal.aborted)
            setError(
              'The sketchbook didn’t load. Try again when you’re back online.',
            )
        }
      }
    }
    void open()
    return () => {
      live.current = false
      controller.abort()
      stopStream.current?.()
      // A reload keeps a finished game; leaving it means the next one is new.
      if (saved.current?.finished) forget()
    }
  }, [])
  const last = results.at(-1)
  const sketch = local
    ? sketches[round]
    : phase === 'result'
      ? last?.sketch
      : undefined
  const strokes = sketch?.strokes || current?.strokes || []
  const duration =
    local && sketch
      ? Math.max(...sketch.strokes.flatMap((s) => s.t))
      : current?.duration_ms || 0
  async function start() {
    setPhase('loading')
    setLooks([])
    try {
      if (gameId) {
        // Save the attempted start before sending: a reload cannot restart it.
        saved.current!.started = round
        persist()
        const value = await beatApi.start(gameId, round)
        if (!live.current) return
        setCurrent(value)
        saved.current!.strokes[round] = value.strokes
        persist()
        clock.current.start = performance.now()
        stopStream.current = watchBeat(
          gameId,
          round,
          (l) => setLooks((old) => [...old, l]),
          interrupt,
        )
      } else clock.current.start = performance.now()
      clock.current.answered = false
      tap.current = undefined
      setTime(0)
      setPhase('replay')
    } catch {
      interrupt()
    }
  }
  function buzz() {
    clock.current.buzz = performance.now() - clock.current.start
    clock.current.chooseDeadline = performance.now() + 4000
    stopStream.current?.()
    if (gameId) {
      tap.current = beatApi.buzz(gameId, round, clock.current.buzz)
      void tap.current.catch(interrupt)
    }
    setSeconds(4)
    setPhase('choose')
  }
  async function answer(id: string | null) {
    if (clock.current.answered) return
    clock.current.answered = true
    stopStream.current?.()
    setPhase('settling')
    try {
      if (gameId) {
        await tap.current
        const result = await beatApi.answer(gameId, round, id)
        if (!live.current) return
        setResults((old) => [...old, settled(result, strokes)])
        if (result.summary) {
          setSummary(result.summary)
          saved.current!.finished = true
          persist()
        }
      } else if (sketch) {
        setResults((old) => [
          ...old,
          {
            sketch,
            player: id === sketch.word ? clock.current.buzz : null,
            jev: buzzTime(sketch),
            correct: id === sketch.word,
          },
        ])
      }
      setPhase('result')
      setTime(duration)
    } catch {
      interrupt()
    }
  }
  useEffect(() => {
    if (phase !== 'replay' && phase !== 'choose') return
    const timer = setInterval(() => {
      if (phase === 'replay') {
        const now = performance.now() - clock.current.start
        setTime(Math.min(now, duration))
        if (now >= duration + 4000) answer(null)
      } else {
        const left = Math.max(
          0,
          clock.current.chooseDeadline - performance.now(),
        )
        setSeconds(Math.ceil(left / 1000))
        if (!left) answer(null)
      }
    }, 30)
    return () => clearInterval(timer)
    // answer uses this round's sketch and duration; the phase owns its clock.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, round, duration])
  const received = looks.filter((l) => l.t <= time).at(-1)
  const latest =
    local || phase === 'result'
      ? sketch?.timeline.filter((l) => l.ms <= time).at(-1)?.odds
      : received
        ? {
            ranked: received.top3,
            confidence: received.confidence,
            choice: received.choice || '',
            target: { rank: 0, p: 0 },
          }
        : undefined
  const verifiedCard = useMemo<Card | undefined>(() => {
    if (!gameId || !summary) return undefined
    const best = results.reduce(
      (winner, r) =>
        (r.beat ? r.jev! - r.player! : 0) >
        (winner.beat ? winner.jev! - winner.player! : 0)
          ? r
          : winner,
      results[0],
    )
    return {
      ...fromPublicCard({
        kind: 'beat',
        verified: true,
        beats: summary.beats,
        rounds: 6,
        margin_ms: summary.margin_ms,
        results: results.map((r) => ({
          word_id: r.sketch.word,
          label: r.sketch.label,
          correct: r.correct,
          player_ms: r.player,
          jev_ms: r.jev!,
        })),
        // Ranked sketches arrive moved and resized, so some pass the 0 to 1000
        // frame the card draws. This is the same view the page uses.
        strokes: (best?.sketch.strokes || []).map((s) => ({
          ...s,
          x: s.x.map((v) => (v + 130) / 1.26),
          y: s.y.map((v) => (v + 130) / 1.26),
        })),
      }),
      request: { kind: 'beat', beat_game_id: gameId },
    }
  }, [gameId, summary, results])
  const share = useMemo<Card | null>(() => {
    const r = results.at(-1)
    return r
      ? {
          request: {
            kind: 'beat',
            beat: {
              sketch_id: r.sketch.id,
              word: r.sketch.label,
              player_ms: r.player === null ? null : Math.round(r.player),
              jev_ms: r.jev === null ? null : Math.round(r.jev),
              player_correct: r.correct,
            },
          },
          word: r.sketch.label,
          strokes: r.sketch.strokes,
          elapsed: r.player || 0,
          cost: 0,
          guesses: r.sketch.timeline
            .map((t) => t.odds.ranked[0]?.label)
            .filter(
              (label, i, all) => !!label && (i === 0 || label !== all[i - 1]),
            ),
          won: r.jev !== null,
          beat: { player: r.player, jev: r.jev, playerCorrect: r.correct },
        }
      : null
  }, [results])
  if (error)
    return (
      <div className="flex flex-col gap-4">
        <p role="alert" className="typ-medium text-pretty">
          {error}
        </p>
        <Button onClick={onHome}>Back to start</Button>
      </div>
    )
  if (phase === 'interrupted')
    return (
      <section ref={root} className="flex flex-col gap-4">
        <h2 className="typ-h2">This game was interrupted.</h2>
        <Button onClick={onNew}>Start a new game</Button>
      </section>
    )
  if (phase === 'loading' && !gameId && !local)
    return (
      <p className="typ-medium" role="status">
        Opening the sketchbook…
      </p>
    )
  const secondsText = beatTime
  return (
    <section ref={root} className="flex flex-col gap-6" aria-label="Beat Jev">
      <p className="sr-only" role="status" aria-atomic="true">
        {phase === 'choose' ? 'Pick the word. Four choices, four seconds.' : ''}
      </p>
      <div className="flex flex-col gap-3">
        <p className="typ-caption">No drawing. No Jev calls. Free to play.</p>
        <h2 className="typ-h2 text-balance">
          {phase === 'summary'
            ? 'Human vs Jev. The results.'
            : 'Can you beat Jev?'}
        </h2>
        {local && (
          <p className="typ-small text-pretty">
            {
              "This game won't count on the leaderboard because Jevoodle's server didn't answer."
            }
          </p>
        )}
        {phase !== 'summary' && (
          <p className="typ-small text-pretty">
            Watch a sketch unfold. Know it before Jev does? Tap “I know it!” and
            pick the word within four seconds. Right before Jev earns a point. A
            wrong word or no pick loses one. Not tapping costs nothing.
          </p>
        )}
      </div>
      {phase !== 'summary' ? (
        <>
          <div className="flex justify-between">
            <p className="typ-caption">Round {round + 1} / 6</p>
            <span className="typ-mono">{(time / 1000).toFixed(1)} s</span>
          </div>
          <div className="jev-play-grid">
            <div className="flex flex-col gap-4">
              <div className="jev-beat-canvas">
                <Sketch
                  strokes={partial(strokes, time)}
                  viewBox={gameId ? '-130 -130 1260 1260' : undefined}
                  label="Replaying a mystery sketch"
                />
              </div>
              {(phase === 'loading' || phase === 'settling') && (
                <p role="status">
                  {phase === 'loading'
                    ? 'Starting replay…'
                    : 'Checking your answer…'}
                </p>
              )}
              {phase === 'ready' && (
                <Button onClick={() => void start()}>Start replay</Button>
              )}
              {phase === 'replay' && (
                <Button data-buzz onClick={buzz}>
                  I know it!
                </Button>
              )}
              {phase === 'choose' && (
                <div className="flex flex-col gap-4">
                  <p className="typ-h6" role="timer">
                    Pick one: {seconds} seconds
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {(current?.options || sketch?.options || []).map(
                      (option) => (
                        <Button
                          data-beat-answer
                          key={option.id}
                          variant="secondary"
                          onClick={() => {
                            if (
                              performance.now() < clock.current.chooseDeadline
                            )
                              answer(option.id)
                            else answer(null)
                          }}
                        >
                          {option.label}
                        </Button>
                      ),
                    )}
                  </div>
                </div>
              )}
            </div>
            <div className="flex flex-col gap-6">
              <Odds
                data={latest}
                target={phase === 'result' ? last?.sketch.word || '' : ''}
                title="Jev’s guesses"
                judged={false}
              />
              {phase === 'result' && last && (
                <div className="flex flex-col gap-4" role="status">
                  <h3 className="typ-h4">{reveal(last.sketch.label)}</h3>
                  <p className="typ-h6 text-balance">
                    You: {secondsText(last.player)}. Jev:{' '}
                    {secondsText(last.jev)}.
                  </p>
                  <p className="typ-small">
                    {(
                      gameId
                        ? last.beat
                        : last.correct &&
                          (last.jev === null || last.player! < last.jev)
                    )
                      ? 'You beat Jev to it!'
                      : last.correct
                        ? 'Jev got there first. Rematch?'
                        : 'That one got away.'}
                  </p>
                  <Button
                    data-beat-next
                    onClick={() => {
                      if (round === 5) setPhase('summary')
                      else {
                        setRound((r) => r + 1)
                        setTime(0)
                        setCurrent(undefined)
                        setLooks([])
                        setPhase('ready')
                      }
                    }}
                  >
                    {round === 5 ? 'See results' : 'Next sketch'}
                  </Button>
                </div>
              )}
            </div>
          </div>
        </>
      ) : (
        <>
          {summary && (
            <p className="typ-h4">
              You beat Jev on {summary.beats} of 6 sketches
            </p>
          )}
          {summary && (summary.wrong ?? 0) > 0 && (
            <p className="typ-body text-pretty">
              {summary.wrong} wrong pick{summary.wrong === 1 ? '' : 's'}, so
              your score is {beatScore(summary)}.
            </p>
          )}
          <div className="jev-beat-summary">
            {results.map((r, i) => (
              <article key={i} className="flex flex-col gap-3">
                <Sketch
                  strokes={r.sketch.strokes}
                  label={r.sketch.label}
                  viewBox={gameId ? '-130 -130 1260 1260' : undefined}
                />
                <h3 className="typ-h6">{r.sketch.label}</h3>
                <p className="typ-small text-pretty">
                  You: {secondsText(r.player)}. Jev: {secondsText(r.jev)}.
                </p>
              </article>
            ))}
          </div>
          {gameId && <BeatResultBoards />}
          {(gameId ? verifiedCard : share) && (
            <ShareCard result={(gameId ? verifiedCard : share)!} />
          )}
          <Button className="self-start" onClick={onNew}>
            Play again
          </Button>
        </>
      )}
      <DatasetCredit />
    </section>
  )
}
