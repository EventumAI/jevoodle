'use client'
import {
  DailyStart,
  Leaderboard,
  DuelStart,
  CompetitionResult,
  CreateChallenge,
  ChallengeActivity,
} from './Competition'
import { Suspense, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { awaitGame, type WaitingState } from './admission'
import { AdmissionRouteGuard, Waiting } from './Waiting'
import Image from 'next/image'
import { Button } from '@/components/jevoodle/local/Button'
import { Chevron } from '@/components/jevoodle/local/Chevron'
import {
  api,
  ApiError,
  clientId,
  type Game,
  type GameRequest,
  type Taught,
  type BudgetInfo,
} from './api'
import { latestGameCost, threeStrikes, Round, type RoundResult } from './Round'
import { DatasetCredit, Results } from './Results'
import { ResultBoards } from './ResultBoards'
import { Teach } from './Teach'
import { Beat } from './Beat'
import { Demo } from './Demo'
import { JevMark } from './Jev'
import './jevoodle.css'
import { retry } from './recovery'
import { PlayerNameProvider } from './PlayerName'
import { Resting } from './Resting'
import { Sketch } from './Drawing'
import { PUBLIC_BASE, named, shareRound, type Lesson } from './sharing'
const NOTICE =
  "Drawings you make are saved with a random player ID, not your name or email. Other players may see them as someone's drawing twin, and anyone with a link you share or a challenge you send can see the drawings in it. Your best scores appear on the leaderboards under a made-up name. If you change it, everyone can see the new name with your scores and Daily drawings."
type Screen =
  | 'start'
  | 'draw'
  | 'teach'
  | 'beat'
  | 'results'
  | 'error'
  | 'resting'
  | 'challenge'
  | 'daily'
  | 'duel'
  | 'leaderboard'
export function Jevoodle(props: Parameters<typeof Play>[0]) {
  return (
    <PlayerNameProvider>
      <Play {...props} />
    </PlayerNameProvider>
  )
}
function Play({
  initialScreen = 'start',
  challengeId,
}: {
  initialScreen?: 'start' | 'daily' | 'leaderboard' | 'duel'
  challengeId?: string
}) {
  const [screen, setScreen] = useState<Screen>(initialScreen),
    [challengeIntent, setChallengeIntent] = useState<{ friend?: string }>(),
    [dailyRefresh, setDailyRefresh] = useState(0),
    [mode, setMode] = useState<
      'classic' | 'teach' | 'challenge' | 'daily' | 'duel'
    >('classic'),
    [game, setGame] = useState<Game>(),
    [index, setIndex] = useState(0),
    [results, setResults] = useState<RoundResult[]>([]),
    [over, setOver] = useState(false),
    [loading, setLoading] = useState(false),
    [waiting, setWaiting] = useState<WaitingState>(),
    [statusState, setStatusState] = useState<'loading' | 'ready' | 'failed'>(
      'loading',
    ),
    [budget, setBudget] = useState<BudgetInfo>({}),
    [errorText, setErrorText] = useState(''),
    [lesson, setLesson] = useState<Lesson>(),
    [challengeError, setChallengeError] = useState('')
  const isWaiting = !!waiting
  const pathname = usePathname()
  const admission = useRef<AbortController | undefined>(undefined)
  const withdrawn = errorText === 'This taught word is no longer available.'
  const section = useRef<HTMLDivElement>(null),
    starting = useRef(false)
  const screenRef = useRef(screen),
    statusRequest = useRef(0),
    alive = useRef(true)
  function updateBudget(info: BudgetInfo) {
    setBudget(info)
  }
  async function refreshStatus() {
    const request = ++statusRequest.current
    setStatusState('loading')
    try {
      const s = await retry(
        () => api.status(),
        () => alive.current && request === statusRequest.current,
      )
      if (!alive.current || request !== statusRequest.current) return
      setStatusState('ready')
      setBudget(s)
      if (screenRef.current === 'start' || screenRef.current === 'resting')
        navigate(s.budget_state === 'resting' ? 'resting' : 'start', false)
    } catch {
      if (alive.current && request === statusRequest.current)
        setStatusState('failed')
    }
  }
  useEffect(() => {
    alive.current = true
    void refreshStatus()
    const params = new URLSearchParams(window.location.search),
      teachId = params.get('teach'),
      from = params.get('from')
    if (params.has('beat')) navigate('beat', false)
    if (teachId) {
      navigate('challenge', false)
      void Promise.all([
        api.taught(teachId),
        from
          ? api.shared(from).catch(() => undefined)
          : Promise.resolve(undefined),
      ])
        .then(([taught, share]) => {
          if (alive.current)
            setLesson({
              kind: 'challenge',
              teach_id: teachId,
              name: taught.name,
              examples: taught.examples,
              friendTime:
                share && share.teach_id === teachId
                  ? shareRound(share).elapsed_ms
                  : undefined,
            })
        })
        .catch((error) => {
          if (alive.current)
            setChallengeError(
              error instanceof ApiError &&
                error.body.error === 'teach_not_found'
                ? 'This word was taken down'
                : 'This word could not load. Please try again later.',
            )
        })
    }
    const requests = statusRequest
    return () => {
      alive.current = false
      admission.current?.abort()
      requests.current++
    }
    // One startup request; deliberate retries use the same function.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    const stop = () => {
      admission.current?.abort()
      admission.current = undefined
      starting.current = false
      setLoading(false)
      setWaiting(undefined)
    }
    window.addEventListener('popstate', stop)
    window.addEventListener('pagehide', stop)
    return () => {
      admission.current?.abort()
      window.removeEventListener('popstate', stop)
      window.removeEventListener('pagehide', stop)
    }
  }, [pathname])
  useEffect(() => {
    const heading = section.current?.querySelector<HTMLElement>(
      isWaiting ? '.jev-waiting h2' : screen === 'start' ? 'h1' : 'section h2',
    )
    heading?.setAttribute('tabindex', '-1')
    heading?.focus({ preventScroll: true })
  }, [screen, index, isWaiting])
  function cancelStart() {
    admission.current?.abort()
    admission.current = undefined
    starting.current = false
    setLoading(false)
    setWaiting(undefined)
  }
  function navigate(next: Screen, refresh = true) {
    cancelStart()
    if (['start', 'daily', 'teach', 'beat'].includes(next))
      setChallengeIntent(undefined)
    if (next === 'beat') {
      const url = new URL(window.location.href)
      url.searchParams.set('beat', '1')
      window.history.replaceState(null, '', url)
    }
    screenRef.current = next
    setScreen(next)
    window.setTimeout(() => window.scrollTo({ top: 0 }), 0)
    if (next === 'start') {
      const url = new URL(window.location.href)
      url.searchParams.delete('beat')
      url.searchParams.delete('teach')
      url.searchParams.delete('from')
      window.history.replaceState(null, '', url)
      setChallengeError('')
      if (refresh) void refreshStatus()
    }
  }
  function error(e: unknown) {
    if (e instanceof ApiError && e.body.error === 'resting') {
      setBudget(e.body)
      navigate('resting')
    } else {
      setErrorText(
        e instanceof ApiError && e.body.error === 'teach_not_found'
          ? 'This taught word is no longer available.'
          : 'Jev didn’t answer just now. Retry the connection, or play Beat Jev.',
      )
      navigate('error')
    }
  }
  async function start(
    taught?: Taught,
    challenge = false,
    requestedMode?: 'daily' | 'duel',
    fixedIcl?: boolean,
    intent?: { friend?: string },
  ) {
    if (starting.current) return
    starting.current = true
    setChallengeIntent(intent)
    const controller = new AbortController()
    admission.current = controller
    setLoading(true)
    try {
      const nextMode =
        requestedMode ||
        (taught ? (challenge ? 'challenge' : 'teach') : 'classic')
      const body: GameRequest = {
        mode: nextMode,
        ...(nextMode === 'duel' ? { challenge_id: challengeId } : {}),
        deck: 'everyday',
        icl: nextMode === 'duel' ? (fixedIcl ?? false) : false,
        client_id: clientId(),
        ...(taught ? { teach_id: taught.teach_id } : {}),
      }
      const fresh = await awaitGame(body, controller.signal, setWaiting)
      if (
        controller.signal.aborted ||
        !alive.current ||
        admission.current !== controller
      )
        return
      setBudget(fresh)
      if (fresh.budget_state === 'resting') {
        navigate('resting')
        return
      }
      if (!challenge)
        setLesson(
          taught
            ? {
                kind: 'teach',
                teach_id: taught.teach_id,
                name: taught.name,
                examples: taught.examples || [],
              }
            : undefined,
        )
      setMode(nextMode)
      setGame(fresh)
      setIndex(0)
      setResults([])
      setOver(false)
      navigate('draw')
    } catch (e) {
      if (
        controller.signal.aborted ||
        !alive.current ||
        admission.current !== controller
      )
        return
      if (e instanceof ApiError && e.body.error === 'already_played') {
        setDailyRefresh((v) => v + 1)
        navigate('daily', false)
        return
      }
      if (
        challenge &&
        e instanceof ApiError &&
        e.body.error === 'teach_not_found'
      ) {
        setChallengeError('This word was taken down')
        navigate('challenge', false)
      } else error(e)
    } finally {
      if (alive.current && admission.current === controller) cancelStart()
    }
  }
  function complete(result: RoundResult, ended: boolean) {
    setResults((old) => [...old, result])
    if (ended || index === game!.rounds - 1) {
      setOver(threeStrikes(result))
      navigate('results')
    } else if (budget.budget_state === 'resting') {
      navigate('resting')
    } else {
      setIndex((i) => i + 1)
      window.scrollTo({ top: 0 })
    }
  }
  return (
    <div
      ref={section}
      className={`jevoodle mx-auto w-full max-w-main px-margin ${screen === 'draw' ? 'jev-is-playing' : screen === 'start' ? 'jev-home' : ''}`}
    >
      <header className="jev-header">
        <div className="jev-wordmarks">
          <Link href="https://www.eventum.ai" aria-label="Eventum home">
            <Image
              src="/brand/logo-header.svg"
              alt="Eventum"
              width={120}
              height={28}
            />
          </Link>
          <span className="typ-caption text-text-grey">×</span>
          {/* A new tab keeps a game in progress; the referrer tells TypeSafe where the visit came from. */}
          <a
            href="https://typesafe.ai"
            target="_blank"
            rel="noopener"
            aria-label="TypeSafe website, opens in a new tab"
          >
            <Image
              src="/brand/partners/typesafe-ai-wordmark-dark.svg"
              alt="TypeSafe"
              width={124}
              height={28}
            />
          </a>
        </div>
        <Link href="https://www.eventum.ai" className="typ-tiny text-pretty">
          Built by Eventum, a TypeSafe implementation partner
        </Link>
        {screen !== 'start' && (
          <Button
            variant="secondary"
            iconPosition="none"
            onClick={() => navigate('start')}
          >
            Back to start
          </Button>
        )}
      </header>
      {loading && (
        <Suspense fallback={null}>
          <AdmissionRouteGuard onLeave={cancelStart} />
        </Suspense>
      )}
      <h1
        className={
          screen === 'start' && !waiting ? 'typ-super jev-title' : 'sr-only'
        }
      >
        Jevoodle
        <span className="text-text-coral" aria-hidden="true">
          .
        </span>
      </h1>
      {waiting && <Waiting state={waiting} onLeave={cancelStart} />}
      <div hidden={!!waiting}>
        {screen === 'start' && (
          <section className="jev-start-grid">
            <p className="jev-start-tagline typ-large">
              You draw. Jev guesses.
            </p>
            <Demo />
            <div className="jev-start-actions">
              <Button
                size="large"
                className="jev-draw-button"
                onClick={() => void start()}
                disabled={
                  loading ||
                  statusState !== 'ready' ||
                  budget.budget_state === 'resting'
                }
              >
                {loading ? 'Opening the sketchbook…' : 'Play'}
              </Button>
              <p className="typ-caption">6 words · 20 seconds each</p>
              <p className="jev-short-notice typ-tiny text-pretty text-text-grey">
                Drawings you make are saved and may be shown to other players.{' '}
                <Link href="https://www.eventum.ai/privacy">
                  Privacy policy
                </Link>
              </p>
              <ChallengeActivity />
              <div className="jev-secondary-actions">
                <Button
                  variant="secondary"
                  onClick={() => navigate('daily', false)}
                >
                  Daily
                </Button>
                <Button
                  variant="secondary"
                  onClick={() =>
                    void start(undefined, false, undefined, undefined, {})
                  }
                  disabled={
                    loading ||
                    statusState !== 'ready' ||
                    budget.budget_state === 'resting'
                  }
                >
                  Challenge a friend
                </Button>
              </div>
              <nav
                className="jev-small-links typ-small"
                aria-label="More ways to play"
              >
                <button onClick={() => navigate('teach')}>
                  Teach Jev a word
                </button>
                <span aria-hidden="true">·</span>
                <button onClick={() => navigate('beat')}>Beat Jev</button>
                <span aria-hidden="true">·</span>
                <Link href="/leaderboard">Leaderboard</Link>
              </nav>
              <Link href="/jev" className="jev-meet">
                <JevMark />
                <span className="flex min-w-0 flex-1 flex-col gap-3">
                  <span className="typ-h6">Learn more about Jev</span>
                  <span className="typ-small text-pretty">
                    The AI model from TypeSafe that guesses while you draw.
                  </span>
                </span>
                <Chevron direction="right" />
              </Link>
              {statusState === 'failed' && (
                <div className="flex flex-col gap-3" role="status">
                  <p className="typ-small">
                    Jev’s decks didn’t load. Beat Jev is ready to play.
                  </p>
                  <Button onClick={() => void refreshStatus()}>
                    Retry connection
                  </Button>
                </div>
              )}
              {statusState === 'loading' && (
                <p className="typ-tiny">
                  Waiting for Jev’s decks. Beat Jev is ready to play.
                </p>
              )}
            </div>
          </section>
        )}
        {screen === 'daily' && (
          <DailyStart
            key={dailyRefresh}
            onStart={() => void start(undefined, false, 'daily')}
            onClassic={() => void start()}
            loading={loading}
            boards={
              <ResultBoards
                onDaily={() => void start(undefined, false, 'daily')}
              />
            }
          />
        )}
        {screen === 'leaderboard' && <Leaderboard />}
        {screen === 'duel' && challengeId && (
          <DuelStart
            id={challengeId}
            onStart={(d) => void start(undefined, false, 'duel', d.icl)}
            loading={loading}
          />
        )}
        {screen === 'challenge' && (
          <section
            className="jev-challenge-start flex flex-col gap-6"
            aria-label="Challenge start"
          >
            <p className="typ-caption">A friend’s word. Your pencil.</p>
            <h2 className="typ-h2 text-balance">
              {challengeError ||
                (lesson
                  ? `Draw ${named(lesson.name)} for Jev`
                  : 'Finding your friend’s word…')}
            </h2>
            {lesson && !challengeError && (
              <>
                <p className="typ-small">How your friend drew it</p>
                <div className="jev-teach-grid">
                  {lesson.examples.map((strokes, i) => (
                    <Sketch
                      key={i}
                      strokes={strokes}
                      label={`Friend’s example ${i + 1}`}
                    />
                  ))}
                </div>
                <Button
                  onClick={() =>
                    void start(
                      {
                        teach_id: lesson.teach_id,
                        name: lesson.name,
                        examples: lesson.examples,
                      },
                      true,
                    )
                  }
                  disabled={loading}
                >
                  Play
                </Button>
              </>
            )}
            {challengeError && (
              <Button
                href={PUBLIC_BASE}
                onClick={(e) => {
                  e.preventDefault()
                  navigate('start')
                }}
              >
                Play Jevoodle
              </Button>
            )}
          </section>
        )}
        {screen === 'draw' && game && (
          <Round
            key={`${game.game_id}-${index}`}
            game={game}
            lessonKind={lesson?.kind}
            challengeLine={
              challengeIntent
                ? challengeIntent.friend
                  ? `Play six new words. Then send them to ${challengeIntent.friend}.`
                  : 'Play six words. Then send the same six to a friend.'
                : undefined
            }
            index={index}
            onComplete={complete}
            onBudget={updateBudget}
            onBeat={() => navigate('beat')}
            onHome={() => navigate('start')}
            priorCost={latestGameCost(results)}
            priorScore={results.at(-1)?.end.game?.score || 0}
          />
        )}
        {screen === 'teach' && (
          <Teach onTaught={(t) => void start(t)} onError={error} />
        )}
        {screen === 'beat' && <Beat onHome={() => navigate('start')} />}
        {screen === 'results' && (
          <>
            {(mode === 'daily' || mode === 'duel') && game && (
              <CompetitionResult
                mode={mode}
                gameId={game.game_id}
                challengeId={challengeId}
                results={results}
                onClassic={() => void start()}
                onChallenge={(friend) =>
                  void start(undefined, false, undefined, undefined, { friend })
                }
                onDaily={() => navigate('daily', false)}
              />
            )}
            {mode === 'classic' &&
              game &&
              (over || results.length === game.rounds) && (
                <CreateChallenge
                  key={game.game_id}
                  gameId={game.game_id}
                  autoOpen={!!challengeIntent}
                  friend={challengeIntent?.friend}
                  score={
                    results.at(-1)?.end.game?.score ??
                    results.reduce((sum, r) => sum + (r.end.score || 0), 0)
                  }
                />
              )}
            <Results
              boards={
                <ResultBoards
                  onDaily={() => void start(undefined, false, 'daily')}
                />
              }
              hideShares={mode === 'daily' || mode === 'duel'}
              results={results}
              gameId={game?.game_id}
              lesson={lesson}
              over={over}
              onHome={() =>
                mode === 'classic' ? void start() : navigate('start')
              }
              onTeach={() => navigate('teach')}
              onBeat={() => navigate('beat')}
            />
          </>
        )}
        {(screen === 'error' || screen === 'resting') && (
          <section className="jev-unavailable flex flex-col gap-6" role="alert">
            <p className="typ-caption">
              {screen === 'resting'
                ? 'Pencils down, for now'
                : withdrawn
                  ? 'Try a fresh word'
                  : 'Jev didn’t answer'}
            </p>
            <h2 className="typ-h2 text-balance">
              {screen === 'resting'
                ? 'Jev is resting.'
                : withdrawn
                  ? errorText
                  : 'Jev’s line went quiet.'}
            </h2>
            {screen === 'resting' ? (
              <Resting budget={budget} />
            ) : (
              <p className="typ-large text-pretty">
                {withdrawn
                  ? 'Teach Jev a fresh word, or play Beat Jev.'
                  : errorText}
              </p>
            )}
            <div className="flex flex-wrap gap-3">
              <Button onClick={() => navigate('beat')}>Play Beat Jev</Button>
              <Button variant="secondary" onClick={() => navigate('start')}>
                {screen === 'resting'
                  ? 'Check availability'
                  : withdrawn
                    ? 'Back to start'
                    : 'Retry connection'}
              </Button>
            </div>
          </section>
        )}
      </div>
      <footer className="jev-footer">
        {(screen !== 'start' || isWaiting) && (
          <>
            <Button
              variant="ghost"
              onClick={() => navigate('leaderboard', false)}
            >
              Leaderboards
            </Button>
            <DatasetCredit />
            <details className="jev-player-id">
              <summary className="typ-tiny">About your player ID</summary>
              <p className="typ-tiny text-pretty pt-4">
                This browser keeps a random player ID to link your visits. The
                game does not set an expiry date for it. Your browser can delete
                it; clearing it does not delete drawings already saved.
              </p>
            </details>
          </>
        )}
        <p className="typ-tiny text-pretty text-text-grey">
          {NOTICE}{' '}
          <Link href="https://www.eventum.ai/privacy">Privacy policy</Link>
        </p>
      </footer>
    </div>
  )
}
