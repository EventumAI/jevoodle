'use client'
import { beatApi, BEAT_BOARD_RULE, type BeatBoard } from './beat-api'
import { BeatBoardTable } from './BeatBoards'
import { sentenceStart } from './sharing'
import { DailyGrid } from './DailyGrid'
import { PlayerName, usePlayerName } from './PlayerName'
import { useEffect, useId, useRef, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/jevoodle/local/Button'
import { ApiError } from './api'
import {
  competition,
  scoreGrid,
  type Board,
  type Daily,
  type Duel,
  type ScoreRound,
  type Comparison,
  type ChallengeActivityItem,
} from './competition-api'
import { Sketch } from './Drawing'
import { PUBLIC_BASE, intents } from './sharing'
import { ShareCard } from './ShareCard'
import type { RoundResult } from './Round'

export function Countdown({ until }: { until: string }) {
  const [now, setNow] = useState<number>()
  useEffect(() => {
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const seconds =
    now === undefined
      ? undefined
      : Math.max(0, Math.floor((Date.parse(until) - now) / 1000))
  return (
    <p className="typ-mono">
      {seconds === undefined
        ? 'Next puzzle countdown…'
        : `Next puzzle in ${Math.floor(seconds / 3600)}:${String(Math.floor(seconds / 60) % 60).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`}
    </p>
  )
}
export function BoardTable({
  board,
  onRefresh,
  daily = false,
  alltime = false,
  compact = false,
}: {
  board: Board | Duel
  onRefresh: () => void
  daily?: boolean
  alltime?: boolean
  compact?: boolean
}) {
  const editorId = useId()
  const editing = usePlayerName().editor === editorId
  const you = board.you
  const listed = board.entries.some((e) => e.player_hash === you?.player_hash)
  const [rounds, setRounds] = useState<ScoreRound[]>(),
    [message, setMessage] = useState(''),
    [loading, setLoading] = useState(false)
  async function drawings(id: string) {
    setLoading(true)
    setMessage('')
    setRounds(undefined)
    try {
      setRounds((await competition.drawings(id)).rounds)
    } catch (e) {
      setMessage(
        e instanceof ApiError && e.body.error === 'not_yet'
          ? 'Finish this Daily to see the drawings, or come back after the day ends.'
          : 'These drawings could not load. Try again.',
      )
    } finally {
      setLoading(false)
    }
  }
  async function report(hash: string) {
    try {
      await competition.reportName(hash)
      onRefresh()
      setMessage('Reported. That name is gone.')
    } catch {
      setMessage('The report could not save. Try again.')
    }
  }
  return (
    <div className="flex flex-col gap-4">
      {you && !listed ? (
        <div className="jev-your-rank typ-h5">
          <PlayerName name={you.name || 'Player'} editorId={editorId} />
          {!editing &&
            `: #${you.rank.toLocaleString()} of ${board.players.toLocaleString()}`}
        </div>
      ) : (
        !(compact && you) && (
          <p className="jev-your-rank typ-h5">
            {you
              ? `You: #${you.rank.toLocaleString()} of ${board.players.toLocaleString()}`
              : `${board.players ? `${board.players.toLocaleString()} player${board.players === 1 ? '' : 's'}${daily ? ' today' : alltime ? ' so far' : ''}.` : daily ? 'Nobody yet today.' : 'Nobody yet.'} Get Jev to guess one word and you’re on the board.`}
          </p>
        )
      )}
      {you?.entry_id && (
        <Button
          variant="secondary"
          onClick={() => void drawings(you.entry_id!)}
        >
          Your Daily drawings
        </Button>
      )}
      {board.entries.length > 0 && (
        <div className="jev-board-scroll">
          <table className="jev-board typ-small">
            <caption className="sr-only">Player rankings</caption>
            <thead>
              <tr>
                <th>Rank</th>
                <th>Name</th>
                <th>Points</th>
                <th>Solved</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {board.entries.map((e) => {
                const own = e.player_hash === you?.player_hash
                return (
                  <tr
                    key={e.player_hash}
                    className={own ? 'jev-own-row' : undefined}
                    aria-label={own ? 'Your ranking' : undefined}
                  >
                    <td>#{e.rank}</td>
                    <td colSpan={own && editing ? 4 : undefined}>
                      {own ? (
                        <PlayerName
                          name={e.name || 'Player'}
                          editorId={editorId}
                        />
                      ) : (
                        e.name || 'Player'
                      )}
                    </td>
                    {!(own && editing) && (
                      <>
                        <td>{e.score.toLocaleString('en-US')}</td>
                        <td>
                          {e.words === undefined
                            ? e.solved
                            : `${e.solved} / ${e.words}`}
                        </td>
                        <td>
                          <div className="flex flex-wrap gap-2">
                            {e.entry_id && (
                              <Button
                                variant="ghost"
                                onClick={() => void drawings(e.entry_id!)}
                              >
                                Drawings
                              </Button>
                            )}
                            {e.named && !own && (
                              <Button
                                variant="ghost"
                                onClick={() => void report(e.player_hash)}
                              >
                                Report
                              </Button>
                            )}
                          </div>
                        </td>
                      </>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {loading && <p role="status">Loading drawings…</p>}
      {message && (
        <p className="typ-small text-pretty" role="status">
          {message}
        </p>
      )}
      {rounds && (
        <div className="jev-results-grid">
          {rounds.map((r, i) => (
            <div key={i} className="flex flex-col gap-3">
              <h3 className="typ-h6">{r.word}</h3>
              {r.strokes ? (
                <Sketch strokes={r.strokes} label={r.word || 'Daily drawing'} />
              ) : (
                <p className="typ-small">Drawing unavailable.</p>
              )}
              <p className="typ-small">
                {r.score.toLocaleString('en-US')} points ·{' '}
                {(r.server_ms / 1000).toFixed(1)} s
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
export function Leaderboard({ day }: { day?: string }) {
  const [kind, setKind] = useState<'drawing' | 'beat'>('drawing')
  const [beatBoard, setBeatBoard] = useState<BeatBoard>()
  useEffect(() => {
    if (new URLSearchParams(location.search).get('board') === 'beat')
      setKind('beat')
  }, [])
  const [tab, setTab] = useState<'daily' | 'alltime'>('daily'),
    [board, setBoard] = useState<Board>(),
    [error, setError] = useState(''),
    [revision, setRevision] = useState(0)
  useEffect(() => {
    let alive = true
    setError('')
    void (
      kind === 'beat'
        ? beatApi.board(tab, day).then((v) => {
            if (alive) setBeatBoard(v)
          })
        : competition.board(tab, day).then((v) => {
            if (alive) setBoard(v)
          })
    ).catch(() => {
      if (alive) setError('The board could not load. Try again.')
    })
    return () => {
      alive = false
    }
  }, [tab, day, revision, kind])
  return (
    <section className="flex flex-col gap-6" aria-label="Leaderboards">
      <h2 className="typ-h2 text-balance">Leaderboards</h2>
      <div className="flex gap-3" role="group" aria-label="Leaderboard game">
        {(['drawing', 'beat'] as const).map((value) => (
          <Button
            key={value}
            aria-pressed={kind === value}
            variant={kind === value ? 'primary' : 'secondary'}
            onClick={() => {
              if (value !== kind) {
                setBoard(undefined)
                setBeatBoard(undefined)
                setKind(value)
              }
            }}
          >
            {value === 'beat' ? 'Beat Jev' : 'Drawing'}
          </Button>
        ))}
      </div>
      <div
        className="flex gap-3"
        role="tablist"
        aria-label="Leaderboard period"
      >
        {(['daily', 'alltime'] as const).map((t) => (
          <Button
            key={t}
            role="tab"
            aria-selected={tab === t}
            variant={tab === t ? 'primary' : 'secondary'}
            onClick={() => {
              if (t !== tab) {
                setBoard(undefined)
                setBeatBoard(undefined)
              }
              setTab(t)
            }}
          >
            {t === 'daily' ? 'Today' : 'All time'}
          </Button>
        ))}
      </div>
      {kind === 'drawing' && (
        <p className="typ-small text-pretty">
          Each player’s best game. Regular games, the Daily and friend
          challenges all count.
        </p>
      )}
      {kind === 'beat' && beatBoard ? (
        <BeatBoardTable
          board={beatBoard}
          onRefresh={() => setRevision((v) => v + 1)}
        />
      ) : kind === 'drawing' && board ? (
        <BoardTable
          board={board}
          daily={tab === 'daily'}
          alltime={tab === 'alltime'}
          onRefresh={() => setRevision((v) => v + 1)}
        />
      ) : error ? (
        <div role="alert">
          <p>{error}</p>
          <Button onClick={() => setRevision((v) => v + 1)}>
            Retry leaderboard
          </Button>
        </div>
      ) : (
        <p role="status">Loading the board…</p>
      )}
      {kind === 'beat' && (
        <p className="typ-small text-pretty">{BEAT_BOARD_RULE}</p>
      )}
    </section>
  )
}
export function DailyStart({
  onStart,
  onClassic,
  loading,
  boards,
}: {
  onStart: () => void
  onClassic: () => void
  loading: boolean
  boards: React.ReactNode
}) {
  const [daily, setDaily] = useState<Daily>(),
    [error, setError] = useState(''),
    [revision, setRevision] = useState(0)
  useEffect(() => {
    void competition
      .daily()
      .then(setDaily)
      .catch(() => setError('The Daily could not load. Try again.'))
  }, [revision])
  if (!daily)
    return (
      <section>
        <h2 className="typ-h2">Daily Jevoodle</h2>
        <p role="status">{error || 'Finding today’s puzzle…'}</p>
        {error && (
          <Button onClick={() => setRevision((v) => v + 1)}>Retry Daily</Button>
        )}
      </section>
    )
  return (
    <section className="flex flex-col gap-6" aria-label="Daily Jevoodle">
      <p className="typ-caption">Five words. One shared puzzle.</p>
      <h2 className="typ-h1">Jevoodle #{daily.number}</h2>
      <p className="typ-large text-pretty">
        Four everyday words. The fifth word is a tricky one.
      </p>
      {daily.played ? (
        <>
          <p className="typ-h2">
            {daily.result?.score.toLocaleString('en-US') || 0} points
          </p>
          <DailyGrid grid={scoreGrid(daily.result?.rounds || [])} />
          <p className="typ-small">
            {daily.result?.solved || 0} / 5 guessed
            {daily.streak > 0 ? ` · ${daily.streak} day streak` : ''}
            {daily.result?.rank ? ` · Daily rank #${daily.result.rank}` : ''}
          </p>
          <p className="typ-small">You’ve played today’s Daily.</p>
          <Button onClick={onClassic}>Play a classic game</Button>
          {boards}
        </>
      ) : (
        <>
          <p className="typ-small text-pretty">
            20 seconds per word. You get one scored try a day, and it starts
            when you press Play. Unplayed words score zero.
          </p>
          <Button onClick={onStart} disabled={loading}>
            {loading ? 'Starting…' : 'Play today’s Daily'}
          </Button>
        </>
      )}
      <Countdown until={daily.resets_at} />
    </section>
  )
}
export function Compare({
  rows,
  creator,
  player = 'You',
}: {
  rows: Comparison[]
  creator: string
  player?: string
}) {
  return (
    <div className="jev-compare-grid">
      {rows.map((r, i) => (
        <article key={i} className="flex flex-col gap-4">
          <h3 className="typ-h5">{sentenceStart(r.word)}</h3>
          <p className="typ-small">
            {r.you.score === r.creator.score
              ? 'A tie'
              : r.you.score > r.creator.score
                ? player === 'You'
                  ? 'You win this word'
                  : `${sentenceStart(player)} wins this word`
                : `${sentenceStart(creator)} wins this word`}
          </p>
          <div className="jev-twins">
            {(
              [
                [player, r.you],
                [creator, r.creator],
              ] as const
            ).map(([name, v]) => (
              <div key={name} className="flex flex-col gap-2">
                <p className="typ-caption">{name}</p>
                {v.strokes ? (
                  <Sketch strokes={v.strokes} label={`${name}: ${r.word}`} />
                ) : (
                  <p className="typ-small">Drawing unavailable.</p>
                )}
                <p className="typ-small">
                  {v.score.toLocaleString('en-US')} points ·{' '}
                  {(v.server_ms / 1000).toFixed(1)} s
                </p>
              </div>
            ))}
          </div>
        </article>
      ))}
    </div>
  )
}
// You can open and replay your own challenge, and change your name there.
const creatorOf = (duel?: Duel, saved?: string) =>
  (duel?.you?.creator && saved) || duel?.creator
export function DuelStart({
  id,
  onStart,
  loading,
}: {
  id: string
  onStart: (d: Duel) => void
  loading: boolean
}) {
  const { saved } = usePlayerName()
  const [duel, setDuel] = useState<Duel>(),
    [error, setError] = useState(''),
    [revision, setRevision] = useState(0)
  useEffect(() => {
    void competition
      .duel(id)
      .then(setDuel)
      .catch((e) =>
        setError(
          e instanceof ApiError && e.status === 404
            ? 'This challenge was taken down'
            : 'The challenge could not load. Try again.',
        ),
      )
  }, [id, revision])
  return (
    <section className="flex flex-col gap-6" aria-label="Friend challenge">
      <p className="typ-caption">Same words. Your turn.</p>
      <h2 className="typ-h1 text-balance">
        {error ||
          (duel?.you?.creator
            ? 'Your challenge'
            : `${creatorOf(duel, saved) || 'A friend'} challenges you`)}
      </h2>
      {duel && (
        <>
          <p className="typ-h2">{duel.score.toLocaleString('en-US')} points</p>
          <p className="typ-large">
            {duel.solved} / {duel.rounds} guessed
          </p>
          <p className="typ-small text-pretty">
            Each word appears after a short countdown.
            {duel.you?.creator || duel.played || !!duel.compare
              ? ' Your first result is on the board. Play again for practice.'
              : ' Your first result counts on the board. Replays are practice.'}
          </p>
          <Button onClick={() => onStart(duel)} disabled={loading}>
            {duel.you?.creator || duel.played || !!duel.compare
              ? 'Play for practice'
              : 'Accept challenge'}
          </Button>
          {duel.you?.creator && (
            <SendChallenge score={duel.score} existingId={id} />
          )}
          {duel.compare && !duel.you?.creator && (
            <Compare
              rows={duel.compare}
              creator={creatorOf(duel, saved) || 'Your friend'}
            />
          )}
          <h3 className="typ-h4">Challenge board</h3>
          <BoardTable
            board={duel}
            onRefresh={() => setRevision((v) => v + 1)}
          />
          <Button
            variant="ghost"
            onClick={() =>
              void competition
                .report(id)
                .then(() => {
                  setDuel(undefined)
                  setError('This challenge was taken down')
                })
                .catch(() => setError('Report failed. Try again.'))
            }
          >
            Report challenge
          </Button>
        </>
      )}
      {!duel && !error && <p role="status">Loading challenge…</p>}
      {error && <Button href={PUBLIC_BASE}>Play Jevoodle</Button>}
    </section>
  )
}
export function ChallengeActivity() {
  const [items, setItems] = useState<ChallengeActivityItem[]>([])
  useEffect(() => {
    let alive = true
    // Reading this key must never create a player on a first visit.
    let saved: string | null = null
    try {
      saved = localStorage.getItem('jevoodle.client_id')
    } catch {
      return
    }
    if (!saved || !/^[0-9a-f-]{36}$/i.test(saved)) return
    void competition
      .challenges(saved)
      .then(({ challenges }) => {
        if (alive)
          setItems(
            // One note, for the challenge a friend finished most recently.
            challenges
              .slice()
              .sort((a, b) => Date.parse(b.latest_at) - Date.parse(a.latest_at))
              .slice(0, 1),
          )
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])
  if (!items.length) return null
  return (
    <div className="flex flex-col gap-3" aria-label="Your challenge activity">
      {items.map((item) => {
        const delta = item.best.score - item.score
        return (
          <p key={item.challenge_id} className="typ-small text-pretty">
            Your challenge: {item.friends}{' '}
            {item.friends === 1 ? 'friend' : 'friends'} played.{' '}
            {delta > 0
              ? `${item.best.name} beat you by ${delta.toLocaleString('en-US')}.`
              : delta === 0
                ? `${item.best.name} tied your score.`
                : `You're ahead by ${(-delta).toLocaleString('en-US')}.`}{' '}
            <Link
              className="underline"
              href={`${PUBLIC_BASE}/c/${item.challenge_id}`}
            >
              See the board
            </Link>
          </p>
        )
      })}
    </div>
  )
}
export function CreateChallenge({
  gameId,
  score,
  autoOpen = false,
  friend,
}: {
  gameId: string
  score: number
  autoOpen?: boolean
  friend?: string
}) {
  const [open, setOpen] = useState(autoOpen)
  return open ? (
    <SendChallenge gameId={gameId} score={score} friend={friend} />
  ) : (
    <section className="flex flex-col gap-4">
      <Button variant="secondary" onClick={() => setOpen(true)}>
        Challenge a friend: same 6 words
      </Button>
    </section>
  )
}
function SendChallenge({
  gameId,
  score,
  friend,
  existingId,
}: {
  gameId?: string
  score: number
  friend?: string
  existingId?: string
}) {
  const [id, setId] = useState(existingId),
    [busy, setBusy] = useState(!existingId),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [phone, setPhone] = useState(false)
  const started = useRef(false),
    pending = useRef(false)
  const url = id ? `${PUBLIC_BASE}/c/${id}` : ''
  const text = `I scored ${score.toLocaleString('en-US')} on Jevoodle. Same 6 words. Can you beat me?`
  const links = intents(text, url)
  async function create() {
    if (pending.current || !gameId) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      setId((await competition.create(gameId)).challenge_id)
    } catch (e) {
      setError(
        e instanceof ApiError && e.body.message
          ? e.body.message
          : "Couldn't make your link.",
      )
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  useEffect(() => {
    setPhone(
      !!navigator.share && window.matchMedia('(pointer: coarse)').matches,
    )
    if (started.current || existingId) return
    started.current = true
    void create()
    // One automatic creation per mounted send section, including effect replay.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  async function native() {
    try {
      await navigator.share({ title: 'Jevoodle', text, url })
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError'))
        setMessage('Try WhatsApp, X or Facebook, or copy the link.')
    }
  }
  return (
    <section
      className="jev-share-menu flex flex-col gap-4"
      aria-label="Send your challenge"
    >
      <h2 className="typ-h2 text-balance">Send your challenge</h2>
      <p className="typ-large text-pretty">
        {score.toLocaleString('en-US')} points. Can {friend || 'a friend'} beat
        it?
      </p>
      {busy && (
        <p className="typ-small" role="status">
          Making your link…
        </p>
      )}
      {error && (
        <div className="flex flex-col gap-3">
          <p className="typ-small" role="alert">
            {error}
          </p>
          <Button onClick={() => void create()} disabled={busy}>
            Try again
          </Button>
        </div>
      )}
      <div className="jev-share-actions">
        {phone && (
          <Button disabled={!id} onClick={() => void native()}>
            Send to a friend
          </Button>
        )}
        {(
          [
            ['whatsapp', 'WhatsApp'],
            ['x', 'Post on X'],
            ['facebook', 'Share on Facebook'],
          ] as const
        ).map(([key, label]) => (
          <Button
            key={key}
            variant="secondary"
            disabled={!id}
            onClick={() => window.open(links[key], '_blank', 'noopener')}
          >
            {label}
          </Button>
        ))}
        <Button
          variant="secondary"
          disabled={!id}
          onClick={() =>
            void navigator.clipboard
              .writeText(url)
              .then(() => setMessage('Challenge link copied.'))
              .catch(() => setMessage('Select and copy the link below.'))
          }
        >
          Copy link
        </Button>
      </div>
      <p
        className="typ-small text-pretty select-text break-words"
        data-testid="challenge-message"
      >
        {text}
        {url && (
          <>
            {' '}
            <span>{url}</span>
          </>
        )}
      </p>
      {message && (
        <p className="typ-small" role="status">
          {message}
        </p>
      )}
    </section>
  )
}
export function CompetitionResult({
  mode,
  gameId,
  challengeId,
  results,
  onClassic,
  onDaily,
  onChallenge,
}: {
  mode: 'daily' | 'duel'
  gameId: string
  challengeId?: string
  results: RoundResult[]
  onClassic: () => void
  onChallenge: (friend?: string) => void
  onDaily: () => void
}) {
  const { saved } = usePlayerName()
  const [daily, setDaily] = useState<Daily>(),
    [duel, setDuel] = useState<Duel>(),
    [revision, setRevision] = useState(0),
    [error, setError] = useState('')
  useEffect(() => {
    void (
      mode === 'daily'
        ? competition.daily().then(setDaily)
        : competition.duel(challengeId!).then(setDuel)
    ).catch(() => setError('The result board could not load. Retry.'))
  }, [mode, challengeId, revision])
  const score =
    results.at(-1)?.end.game?.score ??
    results.reduce((n, r) => n + (r.end.score || 0), 0)
  const rounds = results.map((r) => ({
    outcome: r.outcome,
    server_ms: r.end.server_ms ?? r.elapsed,
    score: r.end.score || 0,
  }))
  const comparison = duel?.compare?.map((row, i) => {
    const current = results[i]
    return current
      ? {
          ...row,
          you: {
            outcome: current.outcome,
            server_ms: current.end.server_ms ?? current.elapsed,
            score: current.end.score || 0,
            strokes: current.outcome === 'voided' ? undefined : current.strokes,
          },
        }
      : row
  })
  const delta = score - (duel?.score || 0),
    creator = creatorOf(duel, saved) || 'your friend'
  const publicData =
    mode === 'daily'
      ? {
          kind: 'daily' as const,
          number: daily?.number,
          day: daily?.day,
          score,
          solved: results.filter((r) => r.outcome === 'won').length,
          grid: scoreGrid(rounds),
          streak: daily?.streak || 0,
          rank: daily?.result?.rank ?? null,
        }
      : {
          kind: 'duel' as const,
          score,
          creator_score: duel?.score,
          creator,
          compare: comparison,
          challenge_id: challengeId,
        }
  return (
    <section className="flex flex-col gap-6" aria-label="Competition result">
      <h2 className="typ-h2 text-balance">
        {mode === 'daily'
          ? `Daily #${daily?.number || '…'} complete`
          : duel
            ? delta === 0
              ? `You tied ${creator}`
              : delta > 0
                ? `You beat ${creator} by ${delta.toLocaleString('en-US')}`
                : `${sentenceStart(creator)} wins by ${Math.abs(delta).toLocaleString('en-US')}`
            : 'Finding your friend’s result…'}
      </h2>
      <p className="typ-h1">{score.toLocaleString('en-US')} points</p>
      {mode === 'daily' && (
        <>
          <DailyGrid grid={scoreGrid(rounds)} />
          {!!(daily?.streak || daily?.result?.rank) && (
            <p className="typ-small">
              {[
                daily?.streak ? `${daily.streak} day streak` : '',
                daily?.result?.rank ? `Daily rank #${daily.result.rank}` : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
          <p className="typ-tiny text-pretty">
            Public Daily shares keep drawings hidden until today’s puzzle ends.
          </p>
        </>
      )}
      {(daily || duel) && (
        <ShareCard
          result={{
            rounds: [],
            competition: publicData,
            request: { kind: mode, game_id: gameId },
          }}
          game
        />
      )}
      {comparison && <Compare rows={comparison} creator={creator} />}
      <div className="flex flex-wrap gap-3">
        <Button
          disabled={mode === 'duel' && !duel}
          onClick={() =>
            mode === 'duel'
              ? onChallenge(
                  duel?.you?.creator
                    ? undefined
                    : duel?.creator || 'your friend',
                )
              : onClassic()
          }
        >
          {mode === 'duel'
            ? duel?.you?.creator
              ? 'Make a new challenge'
              : `Challenge ${duel?.creator || 'your friend'} back`
            : 'Play a classic game'}
        </Button>
        {mode === 'duel' && (
          <Button variant="secondary" onClick={onDaily}>
            Play the Daily
          </Button>
        )}
      </div>
      {mode === 'daily' ? (
        <>{daily && <Countdown until={daily.resets_at} />}</>
      ) : (
        duel && (
          <>
            <h3 className="typ-h4">Challenge board</h3>
            <BoardTable
              board={duel}
              onRefresh={() => setRevision((v) => v + 1)}
            />
          </>
        )
      )}
      {error && (
        <>
          <p role="alert">{error}</p>
          <Button
            onClick={() => {
              setError('')
              setRevision((v) => v + 1)
            }}
          >
            Retry result board
          </Button>
        </>
      )}
    </section>
  )
}
