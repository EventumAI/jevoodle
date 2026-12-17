'use client'
import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Button } from '@/components/jevoodle/local/Button'
import { MOTION } from '@/components/jevoodle/local/motion'
import {
  api,
  ApiError,
  type Game,
  type Look,
  type Stroke,
  type End,
  type Outcome,
  type BudgetInfo,
  type EndRequest,
  type Word,
} from './api'
import {
  retry,
  retryable,
  jitter,
  saveFirst,
  failureText,
  dollars,
} from './recovery'
import { Resting, restingText } from './Resting'
import { packet, pointCount } from './strokes'
import { useRoundCountdown } from './countdown'
import { drawPrompt } from './draw-prompt'
import { Drawing } from './Drawing'
import { Odds } from './Odds'
import { Speech, WinBurst, guessSpeech } from './Jev'
export type RoundResult = {
  word: string
  target: string
  strokes: Stroke[]
  outcome: Outcome | 'voided'
  elapsed: number
  guesses: string[]
  lookLog?: { at: number; label: string }[]
  last?: Look
  end: End
}
export function latestGameCost(results: RoundResult[]) {
  return results.reduce(
    (cost, result) =>
      result.end.game?.cost_usd ?? result.last?.game.cost_usd ?? cost,
    0,
  )
}
export function roundGameOver(result: RoundResult) {
  return !!(result.end.game?.over || result.last?.game.over)
}
export function threeStrikes(result: RoundResult) {
  return (
    roundGameOver(result) &&
    Math.max(
      result.end.game?.naughty_rounds || 0,
      result.last?.game.naughty_rounds || 0,
    ) >= 3
  )
}
export const naughtyLines = [
  'That doodle needs a time-out.',
  'Your pencil knows what it did.',
  'Let’s keep the sketchbook friendly.',
  'Straight to pencil detention.',
  'The eraser would like a word.',
  'Even the crayons are blushing.',
  'That is not going on the fridge.',
  'A fresh page might help.',
]
let nextNaughtyLine = 0
export function Round({
  game,
  index,
  onComplete,
  onBudget,
  onBeat,
  onHome,
  priorCost,
  priorScore = 0,
  lessonKind,
  challengeLine,
}: {
  game: Game
  index: number
  onComplete: (result: RoundResult, over: boolean) => void
  onBudget: (info: BudgetInfo) => void
  onBeat: () => void
  onHome: () => void
  challengeLine?: string
  lessonKind?: 'teach' | 'challenge'
  priorScore?: number
  priorCost: number
}) {
  const reduced = useReducedMotion()
  const [target, setTarget] = useState<Word>({ id: '', label: 'Get ready' })
  const [labels, setLabels] = useState<Word[]>(game.deck)
  const [revealing, setRevealing] = useState(false)
  const [promptVisible, setPromptVisible] = useState(false)
  const revealPending = useRef(false)
  const [phase, setPhase] = useState<'ready' | 'playing' | 'result'>('ready')
  const [strokes, setStrokes] = useState<Stroke[]>([]),
    [look, setLook] = useState<Look>(),
    [remaining, setRemaining] = useState(20),
    [speech, setSpeech] = useState('A fresh canvas. A fresh chance.'),
    [busy, setBusy] = useState(false),
    [saving, setSaving] = useState(false),
    [result, setResult] = useState<RoundResult>(),
    [naughtyLine, setNaughtyLine] = useState(naughtyLines[0]),
    [budget, setBudget] = useState<BudgetInfo>(game),
    [problem, setProblem] = useState<{
      text: string
      retry: boolean
      save: boolean
    }>()
  const root = useRef<HTMLElement>(null)
  const taught = game.rounds === 1
  useEffect(() => {
    const heading = root.current?.querySelector<HTMLElement>(
      '[data-testid="target-word"]',
    )
    heading?.focus({ preventScroll: true })
  }, [phase])
  const state = useRef({
    target: { id: '', label: '' } as Word,
    lookLog: [] as { at: number; label: string }[],
    strokes: [] as Stroke[],
    last: undefined as Look | undefined,
    guesses: [] as string[],
    started: 0,
    active: false,
    finishing: false,
    seq: 0,
    signature: '',
    changedAt: 0,
    confirmed: '',
    next: 0,
    pending: null as Promise<void> | null,
    mounted: true,
    completed: false,
    frozen: undefined as EndRequest | undefined,
    failures: 0,
    pausedAt: 0,
    low: game.budget_state !== 'ok',
    icl: game.icl,
  })
  state.current.icl = taught ? false : game.icl
  function change(next: Stroke[]) {
    state.current.strokes = next
    state.current.changedAt = performance.now()
    setStrokes(next)
    if (pointCount(next)) setPromptVisible(false)
  }
  function updateBudget(info: BudgetInfo) {
    setBudget(info)
    onBudget(info)
    if (info.budget_state !== 'ok') state.current.low = true
  }
  async function finish(outcome: Outcome) {
    const s = state.current
    if (s.finishing || !s.active) return
    s.finishing = true
    s.active = false
    setSaving(true)
    const elapsed = Math.min(20000, Math.round(performance.now() - s.started))
    const finalStrokes = packet(s.strokes)
    await s.pending
    if (!s.mounted) return
    s.frozen = {
      game_token: game.game_token,
      round: index,
      strokes: finalStrokes,
      outcome: s.last?.won ? 'won' : outcome,
      elapsed_ms: elapsed,
    }
    await saveFinal()
  }
  async function saveFinal() {
    const s = state.current
    const payload = s.frozen
    if (!payload) return
    setSaving(true)
    setProblem(undefined)
    const last = s.last,
      finalOutcome = payload.outcome,
      finalStrokes = payload.strokes,
      elapsed = payload.elapsed_ms
    try {
      const end = await saveFirst(() =>
        retry(
          () => api.end(payload),
          () => s.mounted,
        ),
      )
      if (!s.mounted) return
      const voided =
        end.naughty?.flag ||
        last?.naughty.flag ||
        end.reason === 'naughty' ||
        end.reason === 'writing' ||
        end.reason === 'voided'
      const next: RoundResult = {
        word: s.target.label,
        target: s.target.id,
        strokes: voided ? [] : finalStrokes,
        outcome: voided ? 'voided' : finalOutcome,
        elapsed: end.server_ms ?? elapsed,
        lookLog: [...s.lookLog],
        guesses: [...s.guesses],
        last,
        end,
      }
      setResult(next)
      setPhase('result')
      setSaving(false)
      if (end.naughty?.flag) {
        setSpeech('Pencils down. Fresh page?')
        setNaughtyLine(naughtyLines[nextNaughtyLine++ % naughtyLines.length])
      } else if (finalOutcome === 'won' && !voided) {
        setSpeech(guessSpeech(s.target.label, true))
        if (!reduced) navigator.vibrate?.([35, 30, 35])
      } else if (finalOutcome === 'timeout' && !voided)
        setSpeech(
          last?.[last.judged_by]?.ranked[0]?.label
            ? `Jev couldn't get it. Its best guess was ${last[last.judged_by]!.ranked[0].label}.`
            : "Jev couldn't get it. It had no guess yet.",
        )
    } catch (error) {
      if (s.mounted) {
        setSaving(false)
        if (error instanceof ApiError && error.body.error === 'resting')
          updateBudget(error.body)
        setProblem({
          text:
            error instanceof ApiError && error.body.error === 'resting'
              ? restingText(error.body)
              : lessonKind === 'challenge' &&
                  error instanceof ApiError &&
                  ['teach_not_found', 'challenge_not_found'].includes(
                    error.body.error,
                  )
                ? error.body.error === 'challenge_not_found'
                  ? 'This challenge was taken down'
                  : 'This word was taken down'
                : failureText(error),
          retry: retryable(error),
          save: true,
        })
      }
    }
  }
  // Each request owns the in-flight slot until it settles, including across
  // timer/skip transitions. A still, target-top drawing gets one confirmation.
  // 409 retries retain
  // the dirty drawing; busy responses move the next eligible send time.
  useEffect(() => {
    const s = state.current
    s.mounted = true
    const timer = window.setInterval(() => {
      if (!s.active || s.finishing) return
      const now = performance.now()
      setRemaining(Math.max(0, (20000 - now + s.started) / 1000))
      if (now - s.started >= 20000) {
        void finish('timeout')
        return
      }
      if (
        s.pending ||
        now < s.next ||
        (pointCount(s.strokes) < 2 && !s.signature) ||
        s.last?.written.flag
      )
        return
      const drawing = packet(s.strokes),
        signature = JSON.stringify({ drawing, icl: s.icl })
      const confirming = signature === s.signature
      if (
        confirming &&
        (s.confirmed === signature ||
          now - s.changedAt < 400 ||
          s.last?.won ||
          s.last?.naughty.flag ||
          s.last?.[s.last.judged_by]?.choice !== s.target.id)
      )
        return
      const interval = s.icl
        ? game.icl_look_interval_ms
        : game.look_interval_ms * (s.low && game.budget_state === 'ok' ? 2 : 1)
      s.next = now + interval
      const sentSeq = ++s.seq
      const pending = api
        .look({
          game_token: game.game_token,
          round: index,
          strokes: drawing,
          icl: s.icl,
          seq: sentSeq,
        })
        .then((response) => {
          if (!s.mounted) return
          if ('busy' in response) {
            setBusy(true)
            s.next = Math.max(s.next, performance.now() + response.next_look_ms)
            return
          }
          if (response.seq !== sentSeq) return
          s.failures = 0
          setProblem(undefined)
          s.signature = signature
          if (confirming) s.confirmed = signature
          else s.confirmed = ''
          s.last = response
          setLook(response)
          setBusy(false)
          s.next = Math.max(s.next, performance.now() + response.next_look_ms)
          updateBudget(response)
          const guess = response[response.judged_by]?.ranked[0]?.label
          if (guess && s.guesses.at(-1) !== guess) {
            s.guesses.push(guess)
            s.lookLog.push({
              at: Math.max(0, performance.now() - s.started),
              label: guess,
            })
          }
          if (response.naughty.flag) {
            setSpeech('Pencils down. Fresh page?')
            setNaughtyLine(
              naughtyLines[nextNaughtyLine++ % naughtyLines.length],
            )
          } else if (response.speak)
            setSpeech(guessSpeech(response.speak.label))
          if (
            response.budget_state === 'resting' ||
            response.won ||
            response.naughty.flag
          ) {
            // Finish after releasing our own promise to avoid self-await.
            window.setTimeout(
              () => void finish(response.won ? 'won' : 'skipped'),
              0,
            )
          }
        })
        .catch((error) => {
          if (!s.mounted || s.finishing) return
          if (
            error instanceof ApiError &&
            error.body.error === 'icl_unavailable'
          ) {
            updateBudget({ budget_state: 'low' })
            if (game.icl) {
              window.setTimeout(() => void finish('skipped'), 0)
              return
            }
            s.next = performance.now() + jitter(game.look_interval_ms * 2)
            setBusy(false)
          } else if (
            error instanceof ApiError &&
            error.body.error === 'resting'
          ) {
            updateBudget(error.body)
            window.setTimeout(() => void finish('skipped'), 0)
          } else if (retryable(error) && ++s.failures < 3) {
            setBusy(true)
            s.next = performance.now() + jitter(500 * s.failures)
          } else {
            s.active = false
            s.pausedAt = performance.now()
            setBusy(false)
            setProblem({
              text:
                lessonKind === 'challenge' &&
                error instanceof ApiError &&
                ['teach_not_found', 'challenge_not_found'].includes(
                  error.body.error,
                )
                  ? error.body.error === 'challenge_not_found'
                    ? 'This challenge was taken down'
                    : 'This word was taken down'
                  : failureText(error),
              retry: retryable(error),
              save: false,
            })
          }
        })
        .finally(() => {
          if (s.pending === pending) s.pending = null
        })
      s.pending = pending
    }, 30)
    return () => {
      s.mounted = false
      s.active = false
      clearInterval(timer)
    }
    // This is one scheduler for this mounted round; changing data lives in refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.game_token, index])
  function complete(next: RoundResult) {
    if (state.current.completed) return
    state.current.completed = true
    onComplete(next, roundGameOver(next))
  }
  useEffect(() => {
    if (!result || (result.outcome !== 'won' && !roundGameOver(result))) return
    const timer = setTimeout(
      () => complete(result),
      MOTION.durations.hero + MOTION.durations.heading,
    )
    return () => clearTimeout(timer)
    // The guard makes a results click and the automatic transition idempotent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, onComplete])
  const countdown = useRoundCountdown(() => void start())
  const [announcement, setAnnouncement] = useState('')
  useEffect(() => {
    // Mount an empty live region first, so its initial 3 is an update too.
    const timer = setTimeout(
      () =>
        setAnnouncement(
          phase === 'ready'
            ? String(countdown || '')
            : phase === 'playing'
              ? drawPrompt(target.label, taught)
              : '',
        ),
      50,
    )
    return () => clearTimeout(timer)
  }, [countdown, phase, target.label, taught])
  useEffect(() => {
    if (!promptVisible) return
    const timer = setTimeout(() => setPromptVisible(false), 2500)
    return () => clearTimeout(timer)
  }, [promptVisible])
  async function start() {
    if (revealPending.current || state.current.started) return
    revealPending.current = true
    setRevealing(true)
    setProblem(undefined)
    try {
      const reveal = await retry(
        () => api.start(game.game_token, index),
        () => state.current.mounted,
      )
      if (!state.current.mounted) return
      state.current.target = reveal.word
      setLabels(reveal.labels)
      setTarget(reveal.word)
      state.current.started =
        performance.now() - Math.max(0, Date.now() - reveal.started_at * 1000)
      state.current.active = true
      setPromptVisible(true)
      setPhase('playing')
    } catch (error) {
      if (state.current.mounted)
        setProblem({
          text: error instanceof ApiError ? error.message : failureText(error),
          retry: retryable(error),
          save: false,
        })
    } finally {
      revealPending.current = false
      setRevealing(false)
    }
  }
  function clearWriting() {
    change([])
    if (state.current.last)
      state.current.last = {
        ...state.current.last,
        written: { flag: false, p: 0 },
      }
    setLook(state.current.last)
  }
  const verdict = result?.end.naughty?.flag ? result.end.naughty : look?.naughty
  const naughty = verdict?.flag || result?.end.reason === 'naughty',
    writing = look?.written.flag && phase === 'playing'
  const time = Math.ceil(remaining)
  return (
    <section
      ref={root}
      className="jev-round flex flex-col gap-4"
      aria-label="Drawing round"
      data-phase={phase}
    >
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </p>
      <div className="jev-round-heading">
        <div className="flex flex-col gap-2">
          <p className="typ-caption">
            {game.rounds === 1
              ? 'The test round'
              : `Round ${index + 1} / ${game.rounds}`}{' '}
            · draw this
          </p>
          <h2
            className="typ-h1 text-balance"
            data-testid="target-word"
            tabIndex={-1}
          >
            {target.label}
          </h2>
        </div>
        <div
          className="jev-timer typ-h4"
          role="timer"
          aria-label={`${time} seconds left`}
        >
          {time}
          <span className="typ-caption"> sec</span>
        </div>
      </div>
      <p className="typ-caption" data-testid="running-score">
        {(result?.end.game?.score ?? priorScore).toLocaleString('en-US')} points
      </p>
      <div className="jev-timer-track" aria-hidden="true">
        <div style={{ transform: `scaleX(${remaining / 20})` }} />
      </div>
      <div className="jev-play-grid">
        <div className="flex flex-col gap-3 min-w-0">
          <div className="jev-canvas-wrap">
            {!naughty && !writing && (
              <Drawing
                strokes={strokes}
                onChange={change}
                startedAt={state.current.started}
                helpId="drawing-help"
                disabled={
                  phase !== 'playing' || state.current.finishing || !!problem
                }
              />
            )}
            {result?.outcome === 'won' && <WinBurst elapsed={result.elapsed} />}
            {busy && !naughty && !writing && (
              <div className="jev-busy typ-small text-pretty" role="status">
                Jev’s pencils are busy. Keep drawing, another look is on its
                way.
              </div>
            )}
            {phase === 'ready' && (
              <div
                className="jev-overlay jev-countdown"
                role="group"
                aria-label="Word card"
              >
                <motion.p
                  key={countdown}
                  data-testid="round-countdown"
                  data-counting={countdown > 0}
                  className="jev-countdown-number typ-super"
                  aria-hidden="true"
                  initial={reduced ? false : { opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: MOTION.durations.heading / 1000 }}
                >
                  {countdown ||
                    (revealing ? 'Draw…' : problem ? 'One moment…' : 'Draw…')}
                </motion.p>
                {index === 0 && challengeLine && countdown > 0 && (
                  <p
                    className="typ-small text-balance"
                    data-testid="challenge-countdown"
                  >
                    {challengeLine}
                  </p>
                )}
                <p className="typ-caption">20 seconds · no writing</p>
              </div>
            )}
            <AnimatePresence>
              {phase === 'playing' && promptVisible && (
                <motion.div
                  className="jev-draw-prompt"
                  data-testid="draw-prompt"
                  aria-hidden="true"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{
                    duration: reduced ? 0 : MOTION.durations.heading / 1000,
                  }}
                >
                  <p className="typ-h2 text-balance">
                    {drawPrompt(target.label, taught)}
                  </p>
                </motion.div>
              )}
            </AnimatePresence>
            {(naughty || writing) && (
              <motion.div
                className={`jev-overlay jev-overlay-solid ${naughty ? 'jev-naughty' : ''}`}
                role="alert"
                initial={false}
                animate={
                  naughty && !reduced
                    ? { x: [0, -6, 6, -4, 4, 0] }
                    : { opacity: 1 }
                }
                transition={{ duration: MOTION.durations.heading / 1000 }}
              >
                <h3 className="typ-h3 text-balance">
                  {naughty
                    ? 'STOP BEING SO NAUGHTY!'
                    : 'Nice try! No writing. Draw it.'}
                </h3>
                {naughty ? (
                  <>
                    <p className="typ-medium text-balance">{naughtyLine}</p>
                    <p className="typ-small text-balance">
                      Jev’s safety check: {verdict?.label || 'naughty drawing'}
                      {verdict?.p !== undefined &&
                        `, ${Math.round(verdict.p * 100)}% sure`}
                    </p>
                    <p className="typ-tiny">
                      This round is void. The drawing is not saved.
                    </p>
                  </>
                ) : (
                  <Button onClick={clearWriting}>Clear and draw again</Button>
                )}
              </motion.div>
            )}
          </div>
          <div className="flex items-center justify-between gap-4">
            <p id="drawing-help" className="typ-tiny text-text-grey">
              Draw with your finger, pen or mouse.
            </p>
            {phase === 'playing' && (
              <Button
                variant="secondary"
                disabled={saving}
                onClick={() => void finish('skipped')}
              >
                Skip
              </Button>
            )}
          </div>
          <details className="jev-hood">
            <summary className="typ-caption">
              Under the hood · {look?.round.looks || 0} looks ·{' '}
              {Math.round(look?.round.median_ms_jev || 0)} ms ·{' '}
              {dollars(
                result?.end.game?.cost_usd ?? look?.game.cost_usd ?? priorCost,
              )}
            </summary>
            <div className="flex flex-col gap-3 pt-4">
              <p className="typ-small text-pretty">
                Jev bills $0.0420 per million input tokens. This look used{' '}
                {look?.tokens.toLocaleString() || 0} tokens.
              </p>
              <p className="typ-tiny text-pretty">
                The answer time is the median Jev time this round, measured by
                the server.
              </p>
              <details>
                <summary className="typ-small">Safety questions</summary>
                <ul className="flex flex-col gap-3 pt-3">
                  {game.safety_questions.map((q, i) => {
                    const occurrence = game.safety_questions
                      .slice(0, i)
                      .filter((item) => item.id === q.id).length
                    const signal = look?.safety.filter(
                      (item) => item.id === q.id,
                    )[occurrence]
                    return (
                      <li
                        className="typ-tiny text-pretty"
                        key={`${q.id}-${occurrence}`}
                      >
                        {q.text}{' '}
                        <strong>{Math.round((signal?.p || 0) * 100)}%</strong>
                      </li>
                    )
                  })}
                  <li className="typ-tiny">
                    Written words: {Math.round((look?.written.p || 0) * 100)}%
                  </li>
                </ul>
              </details>
            </div>
          </details>
          <p className="typ-tiny text-pretty">
            Jev’s question: “{game.question}”
          </p>
        </div>
        <div className="flex flex-col gap-4 min-w-0">
          <Speech text={speech} won={result?.outcome === 'won' && !naughty} />
          <Odds
            labels={labels}
            data={look?.[look.judged_by]}
            target={target.id}
            judged
            title={
              taught
                ? lessonKind === 'challenge'
                  ? "With your friend's three examples"
                  : 'With your three examples'
                : 'Jev’s guesses'
            }
          />

          {budget.budget_state === 'resting' && (
            <div className="flex flex-col gap-3">
              <Resting budget={budget} />
              <Button onClick={onBeat}>Play Beat Jev</Button>
            </div>
          )}
          {problem && (
            <div className="flex flex-col gap-3" role="alert">
              <p className="typ-small text-pretty">{problem.text}</p>
              {[
                'This word was taken down',
                'This challenge was taken down',
              ].includes(problem.text) && (
                <Button onClick={onHome}>Play Jevoodle</Button>
              )}
              {problem.retry && (
                <Button
                  onClick={() => {
                    if (!state.current.started) void start()
                    else if (problem.save) void saveFinal()
                    else {
                      const s = state.current
                      s.failures = 0
                      s.active = true
                      s.next = performance.now()
                      setProblem(undefined)
                    }
                  }}
                >
                  Retry {problem.save ? 'saving round' : 'connection'}
                </Button>
              )}
            </div>
          )}
          {saving && (
            <p className="typ-small" role="status">
              Finishing your round…
            </p>
          )}
          {result && (
            <div className="flex flex-col gap-4">
              <p className="typ-small text-pretty">
                {result.outcome === 'won'
                  ? `Got it in ${(result.elapsed / 1000).toFixed(1)} seconds!`
                  : result.outcome === 'skipped'
                    ? 'New word, fresh start.'
                    : result.outcome === 'voided'
                      ? 'This one stays out of the sketchbook.'
                      : 'A tough one. Try the next word.'}
              </p>
              <p className="typ-medium">
                {(result.end.score ?? 0).toLocaleString('en-US')} points
                {result.end.score_reason ? ` · ${result.end.score_reason}` : ''}
              </p>
              {result.outcome !== 'won' && (
                <Button onClick={() => complete(result)}>
                  {roundGameOver(result) || index === game.rounds - 1
                    ? 'See results'
                    : 'Next round'}
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
