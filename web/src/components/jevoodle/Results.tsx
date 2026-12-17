'use client'
import { ReplayVideo } from './ReplayVideo'
import { PUBLIC_BASE, shareCopy, type Lesson } from './sharing'
import { toPublicCard } from './card-data'
import { useMemo, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/jevoodle/local/Button'
import { api, clientId } from './api'
import { Sketch } from './Drawing'
import { ShareCard, type ShareResult } from './ShareCard'
import { useTwins, twinCostKnown, type TwinState } from './useTwins'
import { dollars } from './recovery'
import { Odds } from './Odds'
import { latestGameCost, type RoundResult } from './Round'
export const DATASET_CREDIT =
  "Sketches from Google's Quick, Draw! dataset (CC BY 4.0)"
export function DatasetCredit() {
  return (
    <p className="typ-tiny text-pretty text-text-grey">
      <Link
        href="https://github.com/googlecreativelab/quickdraw-dataset"
        target="_blank"
        rel="noreferrer"
      >
        {DATASET_CREDIT}
      </Link>
    </p>
  )
}
function Twin({
  data = { status: 'pending' },
  tooSmall = false,
  retryTwin,
}: {
  data?: TwinState
  tooSmall?: boolean
  retryTwin: () => void
}) {
  const [report, setReport] = useState(''),
    [hidden, setHidden] = useState(false)
  async function reportTwin() {
    if (!('twin' in data) || !data.twin) return
    try {
      await api.report(data.twin.drawing_id, clientId())
      setReport('Reported. This twin is out of the pool.')
      setHidden(true)
    } catch {
      setReport('Report didn’t go through. Please try again.')
    }
  }
  return (
    <div className="flex flex-col gap-3" data-testid="twin">
      {!hidden && data.status === 'ready' && data.twin ? (
        <>
          <Sketch
            strokes={data.twin.strokes}
            label={`Drawing twin: ${data.twin.word}`}
          />
          <p className="typ-small">
            {data.twin.word} · {Math.round(data.twin.similarity)}% fingerprint
            match
          </p>
          <p className="typ-tiny text-text-grey">
            {data.twin.source === 'quickdraw'
              ? 'Quick, Draw! dataset'
              : 'another player'}
          </p>
          <Button
            variant="ghost"
            className="self-start min-h-11"
            onClick={reportTwin}
          >
            Report
          </Button>
        </>
      ) : (
        <div
          className="jev-twin-placeholder typ-tiny text-balance"
          role="status"
        >
          {data.status === 'pending'
            ? 'Finding your drawing twin…'
            : report ||
              (data.status === 'failed' || data.status === 'timeout'
                ? 'The twin search could not finish. Try again.'
                : tooSmall
                  ? 'A few more lines would help find a twin.'
                  : 'No twin found this time.')}
        </div>
      )}
      {!hidden && (data.status === 'failed' || data.status === 'timeout') && (
        <Button variant="secondary" onClick={retryTwin}>
          Retry twin
        </Button>
      )}
      {report && !hidden && data.status === 'ready' && (
        <p role="status" className="typ-tiny">
          {report}
        </p>
      )}
    </div>
  )
}
export function Results({
  results,
  onHome,
  onTeach,
  onBeat,
  over,
  gameId,
  lesson,
  hideShares = false,
  boards,
}: {
  hideShares?: boolean
  boards?: React.ReactNode
  gameId?: string
  lesson?: Lesson
  results: RoundResult[]
  onHome: () => void
  onTeach: () => void
  onBeat: () => void
  over: boolean
}) {
  const guessesCost = latestGameCost(results)
  const {
    twins,
    settled,
    metered: twinsMetered,
    fingerprintCost,
    retryTwin,
  } = useTwins(results)
  const metered = twinsMetered && !!results.at(-1)?.end.game
  const costScope = metered ? ('total' as const) : ('guesses' as const)
  const cost = guessesCost + (metered ? fingerprintCost : 0)
  const wins = results.filter((r) => r.outcome === 'won').length
  const gameShare = useMemo(
    () => ({
      cost,
      costScope,
      request: gameId ? { kind: 'game' as const, game_id: gameId } : undefined,
      rounds: results.map((r, i) => ({
        word: r.word,
        strokes: r.strokes,
        guesses: r.guesses,
        elapsed: r.elapsed,
        costScope:
          !r.end.game ||
          (r.end.stored &&
            r.end.drawing_id &&
            !twinCostKnown(twins[r.end.drawing_id]))
            ? ('guesses' as const)
            : ('total' as const),
        cost:
          (r.end.game &&
          r.end.drawing_id &&
          twinCostKnown(twins[r.end.drawing_id])
            ? twins[r.end.drawing_id]?.cost_usd || 0
            : 0) +
          Math.max(
            0,
            latestGameCost(results.slice(0, i + 1)) -
              latestGameCost(results.slice(0, i)),
          ),
        won: r.outcome === 'won',
        outcome: r.outcome,
      })),
    }),
    [results, cost, costScope, twins, gameId],
  )
  const [shareOpen, setShareOpen] = useState(0)
  const [selected, setSelected] = useState(() =>
    Math.max(
      0,
      results.findIndex((r) => r.strokes.length > 0),
    ),
  )
  const roundShares = useMemo<(ShareResult | null)[]>(
    () =>
      results.map((r, i) =>
        r.strokes.length
          ? {
              lesson,
              replay: r,
              request: r.end.drawing_id
                ? {
                    kind: lesson?.kind || 'doodle',
                    drawing_id: r.end.drawing_id,
                    teach_id: lesson?.teach_id,
                    trail: r.guesses.slice(0, 8),
                  }
                : undefined,
              word: r.word,
              strokes: r.strokes,
              guesses: r.guesses,
              elapsed: r.elapsed,
              cost: gameShare.rounds[i].cost,
              costScope: gameShare.rounds[i].costScope,
              won: r.outcome === 'won',
              outcome: r.outcome,
            }
          : null,
      ),
    [results, gameShare, lesson],
  )
  const share = roundShares[selected]
  const challenge = lesson?.kind === 'challenge'
  const actions = (
    <>
      {!hideShares && share && settled && (
        <ShareCard
          key={results[selected]?.end.drawing_id || selected}
          result={share}
          autoOpen={shareOpen}
        />
      )}
      <div className="flex flex-wrap gap-3">
        {!challenge && <Button onClick={onHome}>Play again</Button>}
        <Button variant="secondary" onClick={onTeach}>
          {lesson?.kind === 'challenge'
            ? 'Teach Jev your own word'
            : 'Teach Jev a word'}
        </Button>
        {challenge && <Button onClick={onHome}>Play Jevoodle</Button>}
        {lesson?.kind !== 'challenge' && (
          <Button variant="secondary" onClick={onBeat}>
            Beat Jev
          </Button>
        )}
      </div>
    </>
  )
  return (
    <section className="flex flex-col gap-8" aria-label="Game results">
      <div className="flex flex-col gap-4">
        <p className="typ-caption">The sketchbook</p>
        <h2 className="typ-h2 text-balance">
          {over
            ? 'STOP BEING SO NAUGHTY!'
            : results.length === 1
              ? results[0].outcome === 'won'
                ? lesson?.kind === 'challenge'
                  ? 'Jev got it!'
                  : 'You taught Jev a word.'
                : 'Jev didn’t spot it this time.'
              : wins === 6
                ? 'Six for six. Pencil royalty.'
                : wins >= 4
                  ? 'That pencil has potential.'
                  : wins >= 1
                    ? 'A few strokes of genius.'
                    : 'You have officially stumped Jev.'}
        </h2>
        <p className="typ-small">
          {over
            ? 'Three strikes. Your pencil is in detention.'
            : 'Your doodles, and their long-lost twins.'}
        </p>
      </div>
      <p className="typ-h2" data-testid="game-score">
        {(
          results.at(-1)?.end.game?.score ??
          results.reduce((n, r) => n + (r.end.score || 0), 0)
        ).toLocaleString('en-US')}{' '}
        points
      </p>
      {challenge && (
        <p className="typ-h2">{(results[0].elapsed / 1000).toFixed(1)} s</p>
      )}
      {lesson?.kind === 'challenge' && lesson.friendTime !== undefined && (
        <p className="typ-medium">
          Your friend&apos;s took {(lesson.friendTime / 1000).toFixed(1)} s
        </p>
      )}
      <p
        className="typ-small text-pretty"
        role="status"
        data-testid="game-cost"
        data-cost={settled ? cost : undefined}
        data-guesses-cost={guessesCost}
        data-scope={settled ? costScope : 'pending'}
      >
        {!settled
          ? 'Jev’s total is still adding up. Finding your drawing twins…'
          : `${metered ? 'Jev cost for this game' : 'Jev cost of the guesses'}: ${dollars(cost)}`}
      </p>
      <details className="jev-hood">
        <summary className="typ-caption">Under the hood · game cost</summary>
        <div className="flex flex-col gap-3 pt-4">
          <p className="typ-small">
            Guesses and round-end checks: {dollars(guessesCost)}
          </p>
          <p className="typ-tiny text-pretty">
            A fingerprint compares the answers to 500 yes/no questions about
            each drawing. The percentage is a fingerprint match, not a chance
            that the drawings look alike.
          </p>
          <p className="typ-small">
            Twins (500 questions per drawing):{' '}
            {!settled
              ? 'still adding up'
              : metered
                ? dollars(fingerprintCost)
                : `${dollars(fingerprintCost)} recorded so far; total unavailable, not included`}
          </p>
        </div>
      </details>
      {results.length > 1 && (
        <div className="jev-results-score">
          <p className="typ-h1">
            {wins} / {results.length}
          </p>
          <p className="typ-small">doodles guessed</p>
        </div>
      )}
      {!hideShares &&
        results.length > 1 &&
        results.some((r) => r.strokes.length > 0) &&
        (settled ? (
          <ShareCard result={gameShare} game />
        ) : (
          <Button disabled size="large">
            Share my game
          </Button>
        ))}
      {boards}
      {challenge && actions}
      <div className="jev-results-grid">
        {results.map((r, i) =>
          r.outcome === 'voided' ? null : (
            <article
              className="jev-result"
              key={i}
              data-testid="round-result"
              data-outcome={r.outcome}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="typ-h5">{r.word}</h3>
                <span className="typ-caption">
                  {
                    {
                      won: 'Guessed',
                      timeout: 'Time’s up',
                      skipped: 'Skipped',
                      voided: 'Not counted',
                    }[r.outcome]
                  }{' '}
                  · {(r.elapsed / 1000).toFixed(1)} s
                </span>
              </div>
              <p className="typ-small">
                {(r.end.score ?? 0).toLocaleString('en-US')} points
                {r.end.score_reason ? ` · ${r.end.score_reason}` : ''}
              </p>
              <ReplayVideo
                result={r}
                post={
                  !hideShares && roundShares[i]
                    ? {
                        text: shareCopy(toPublicCard(roundShares[i])),
                        url: PUBLIC_BASE,
                      }
                    : undefined
                }
              />
              <div className="jev-twins">
                <div className="flex flex-col gap-3">
                  <p className="typ-caption">Yours</p>
                  <Sketch strokes={r.strokes} label={`Your ${r.word}`} />
                  <p className="typ-tiny text-pretty">
                    Last guess: {r.guesses.at(-1) || 'No guess'}
                  </p>
                  {!hideShares && r.strokes.length > 0 && (
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setSelected(i)
                        setShareOpen((n) => n + 1)
                        setTimeout(
                          () =>
                            document
                              .querySelector('[aria-label="Share card"]')
                              ?.scrollIntoView({ block: 'center' }),
                          0,
                        )
                      }}
                      disabled={!settled}
                      aria-pressed={selected === i}
                    >
                      Share this doodle
                    </Button>
                  )}
                </div>
                <div className="flex flex-col gap-3">
                  <p className="typ-caption">Your drawing twin</p>
                  {r.end.stored && r.end.drawing_id ? (
                    <Twin
                      data={twins[r.end.drawing_id]}
                      retryTwin={() => retryTwin(r.end.drawing_id!)}
                      tooSmall={r.end.pool_reason === 'too_small'}
                    />
                  ) : (
                    <div className="jev-twin-placeholder typ-tiny text-balance">
                      {r.end.reason === 'too_small' ||
                      r.end.pool_reason === 'too_small'
                        ? 'A few more lines would help find a twin.'
                        : 'No twin for this round.'}
                    </div>
                  )}
                </div>
              </div>
            </article>
          ),
        )}
      </div>
      <DatasetCredit />
      {results.length === 1 && (
        <Odds
          data={results[0].last?.[results[0].last.judged_by]}
          target={results[0].target}
          title={
            lesson?.kind === 'challenge'
              ? "With your friend's three examples"
              : 'With your three examples'
          }
        />
      )}
      {!challenge && actions}
    </section>
  )
}
