'use client'
import { beatTime } from './beat-api'
import { DailyGrid } from './DailyGrid'
import { Compare } from './Competition'
import { useEffect, useRef, useState } from 'react'
import { useReducedMotion } from 'motion/react'
import Link from 'next/link'
import { Button } from '@/components/jevoodle/local/Button'
import { Sketch } from './Drawing'
import { api, ApiError } from './api'
import { dollars } from './recovery'
import { partial } from './strokes'
import {
  PUBLIC_BASE,
  named,
  shareRound,
  shareTitle,
  seconds,
  type PublicShare,
} from './sharing'
import { shareEvent } from './share-events'
import { DatasetCredit } from './Results'
import './jevoodle.css'
export function GoneShare() {
  return (
    <section className="jevoodle jev-public mx-auto w-full max-w-main px-margin flex flex-col gap-6">
      <h1 className="typ-h1 text-balance">This doodle is gone</h1>
      <p className="typ-medium text-pretty">
        Fresh page? There are plenty more doodles to draw.
      </p>
      <Button href={PUBLIC_BASE}>Play Jevoodle</Button>
      <p className="typ-tiny">
        <Link href="https://www.eventum.ai">
          Built by Eventum, a TypeSafe implementation partner
        </Link>
      </p>
    </section>
  )
}
export function SharePage({ id, data }: { id: string; data: PublicShare }) {
  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(false),
    [at, setAt] = useState(Infinity),
    [gone, setGone] = useState(false),
    [message, setMessage] = useState('')
  const viewed = useRef(false),
    reduced = useReducedMotion(),
    round = shareRound(data),
    rounds =
      (Array.isArray(data.rounds) ? data.rounds : undefined) ||
      (data.kind === 'daily' || data.kind === 'duel' ? [] : [round])
  const duration = Math.max(
    1,
    ...rounds.flatMap((r) => (r.strokes || []).flatMap((s) => s.t)),
  )
  useEffect(() => {
    setReady(true)
    if (!viewed.current) {
      viewed.current = true
      shareEvent(id, 'view')
    }
  }, [id])
  useEffect(() => {
    if (!playing) return
    if (reduced) {
      setAt(Infinity)
      setPlaying(false)
      return
    }
    const start = performance.now(),
      timer = setInterval(() => {
        const t = performance.now() - start
        setAt(t)
        if (t >= duration) {
          setPlaying(false)
          setAt(Infinity)
        }
      }, 30)
    return () => clearInterval(timer)
  }, [playing, reduced, duration])
  async function report() {
    try {
      await api.reportShare(id)
      setGone(true)
    } catch (error) {
      setMessage(
        error instanceof ApiError
          ? error.message
          : 'The report could not be sent. Please try again.',
      )
    }
  }
  if (gone) return <GoneShare />
  const challenge = data.kind === 'teach' || data.kind === 'challenge',
    label = challenge
      ? `Draw ${named(data.name || round.word)} for Jev`
      : data.kind === 'daily'
        ? 'Play the Daily'
        : data.kind === 'duel'
          ? 'Accept challenge'
          : 'Play Jevoodle'
  const href =
    data.kind === 'daily'
      ? `${PUBLIC_BASE}/daily`
      : data.kind === 'duel'
        ? `${PUBLIC_BASE}/c/${data.challenge_id}`
        : challenge
          ? `${PUBLIC_BASE}?${new URLSearchParams({ teach: data.teach_id || '', from: id })}`
          : PUBLIC_BASE
  const cost =
    data.kind === 'game'
      ? (data.cost_usd ??
        (rounds.every((r) => r.cost_usd !== undefined)
          ? rounds.reduce((n, r) => n + r.cost_usd!, 0)
          : undefined))
      : round.cost_usd
  return (
    <article
      className="jevoodle jev-public mx-auto w-full max-w-main px-margin flex flex-col gap-6"
      data-testid="public-share"
      data-kind={data.kind}
    >
      <header className="flex flex-col gap-4">
        <p className="typ-caption">Jevoodle · a little ink, a lot of guesses</p>
        <Link className="typ-tiny" href="https://www.eventum.ai">
          Built by Eventum, a TypeSafe implementation partner
        </Link>
        <h1 className="typ-h1 text-balance">{shareTitle(data)}</h1>
      </header>
      <div className="flex flex-wrap gap-3">
        <Button href={href} onClick={() => shareEvent(id, 'play')}>
          {label}
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            setAt(0)
            setPlaying(true)
          }}
          disabled={!ready || playing || !rounds.some((r) => r.strokes?.length)}
        >
          Replay
        </Button>
      </div>
      {data.kind === 'daily' && (
        <section className="flex flex-col gap-5">
          <DailyGrid grid={data.grid || ''} />
          <p className="typ-h2">
            {(data.score || 0).toLocaleString('en-US')} points
          </p>
          <p className="typ-medium">
            {[
              data.rank ? `Rank #${data.rank}` : 'Unranked',
              data.streak ? `${data.streak} day streak` : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {!data.rounds && (
            <p className="typ-small text-pretty">
              The drawings appear after today’s puzzle ends. No spoilers.
            </p>
          )}
        </section>
      )}
      {data.kind === 'duel' && (
        <section className="flex flex-col gap-5">
          <p className="typ-h2">
            {(data.score || 0).toLocaleString('en-US')} to{' '}
            {(data.creator_score || 0).toLocaleString('en-US')}
          </p>
          <Compare
            player={data.name || 'Challenger'}
            rows={data.compare || []}
            creator={data.creator || 'Your friend'}
          />
        </section>
      )}
      {challenge && (
        <div className="flex flex-col gap-4">
          <p className="typ-caption">
            {data.kind === 'teach'
              ? 'My 3 examples'
              : 'How your friend drew it'}
          </p>
          <div className="jev-public-examples">
            {data.examples?.map((strokes, i) => (
              <Sketch
                key={i}
                strokes={strokes}
                label={`Teaching example ${i + 1}`}
              />
            ))}
          </div>
        </div>
      )}
      <div
        className={
          data.kind === 'game' ? 'jev-public-grid' : 'jev-public-doodle'
        }
      >
        {rounds.map((r, i) => {
          const roundDuration = Math.max(
            1,
            ...(r.strokes || []).flatMap((s) => s.t),
          )
          const t = Number.isFinite(at)
            ? Math.min(
                at,
                Math.max(1, ...(r.strokes || []).flatMap((s) => s.t)),
              )
            : Infinity
          const count = Number.isFinite(t)
            ? Math.max(
                1,
                Math.ceil((t / roundDuration) * (r.trail?.length || 0)),
              )
            : r.trail?.length
          return (
            <section key={i} className="jev-public-round flex flex-col gap-4">
              {r.outcome === 'voided' ? (
                <p className="typ-h5">
                  This round stays out of the sketchbook.
                </p>
              ) : (
                <Sketch
                  strokes={partial(r.strokes || [], t)}
                  viewBox="-12 -12 1024 1024"
                  label={`Shared drawing: ${r.word || data.name || data.beat?.word || 'doodle'}`}
                />
              )}
              {r.outcome !== 'voided' && (
                <div className="flex flex-col gap-4">
                  <h2 className="typ-h5 text-balance">
                    {r.word || data.name || data.beat?.word}
                  </h2>
                  <div
                    className="jev-public-trail"
                    aria-label="Jev’s guessing trail"
                  >
                    {(r.trail || []).slice(0, count).map((guess, j) => (
                      <span
                        className="typ-small"
                        key={j}
                        data-final={
                          r.outcome === 'won' &&
                          j === r.trail.length - 1 &&
                          guess === r.word
                        }
                      >
                        {guess}
                        {r.outcome === 'won' &&
                        j === r.trail.length - 1 &&
                        guess === r.word
                          ? '!'
                          : '?'}
                      </span>
                    ))}
                  </div>
                  {data.kind !== 'beat' && (
                    <>
                      <p className="typ-h3">{seconds(r.elapsed_ms)} s</p>
                      <p className="typ-caption">
                        {r.outcome === 'won'
                          ? 'Jev got it'
                          : r.outcome === 'skipped'
                            ? 'Skipped'
                            : 'Stumped Jev'}
                      </p>
                    </>
                  )}
                </div>
              )}
            </section>
          )
        })}
      </div>
      {data.kind === 'beat' && data.verified && (
        <div className="jev-beat-summary">
          {data.results?.map((r, i) => (
            <section key={i} className="flex flex-col gap-3">
              <h2 className="typ-h5">{r.label}</h2>
              <p className="typ-small">
                You: {beatTime(r.player_ms)}. Jev: {beatTime(r.jev_ms)}.
              </p>
            </section>
          ))}
        </div>
      )}
      {data.kind === 'beat' && data.verified && <DatasetCredit />}
      {data.kind === 'beat' && !data.verified && (
        <>
          <p className="typ-medium">
            You:{' '}
            {data.beat?.player_ms === null
              ? 'no correct guess'
              : `${seconds(data.beat?.player_ms)} s`}{' '}
            · Jev:{' '}
            {data.beat?.jev_ms === null
              ? 'no correct guess'
              : `${seconds(data.beat?.jev_ms)} s`}
          </p>
          <DatasetCredit />
        </>
      )}
      {challenge && (
        <p className="typ-small">Taught with 3 drawings. No training.</p>
      )}
      {cost !== undefined && (
        <p className="typ-small">
          Jev cost{data.kind === 'game' ? ' for this game' : ''}:{' '}
          {dollars(cost)}
        </p>
      )}
      <Button
        variant="ghost"
        className="self-start"
        disabled={!ready}
        onClick={() => void report()}
      >
        Report
      </Button>
      <p className="typ-tiny" role="status">
        {message}
      </p>
      <p className="typ-small">
        <Link href="https://www.eventum.ai">
          Built by Eventum, a TypeSafe implementation partner
        </Link>
      </p>
    </article>
  )
}
