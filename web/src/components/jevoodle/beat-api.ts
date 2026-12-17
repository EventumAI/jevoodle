import {
  API_BASE,
  ApiError,
  clientId,
  request,
  type Ranked,
  type Stroke,
  type Word,
} from './api'

export type BeatLook = {
  t: number
  top3: Ranked[]
  confidence: number
  choice?: string
  target_p?: number
  target_rank?: number
}
export type BeatStart = {
  strokes: Stroke[]
  options: Word[]
  duration_ms: number
}
export type BeatAnswer = {
  word_id: string
  label: string
  correct: boolean
  player_ms: number | null
  jev_ms: number
  beat: boolean
  margin_ms: number
  timeline: BeatLook[]
  summary?: BeatSummary
}
export type BeatSummary = {
  beats: number
  correct: number
  wrong?: number
  score?: number
  margin_ms: number
  daily_rank: number | null
  alltime_rank: number | null
}
export type BeatGame = {
  game_id: string
  rounds: (BeatAnswer | null)[]
  finished: boolean
  summary?: BeatSummary
}
export type BeatEntry = {
  rank: number
  player_hash: string
  name: string
  named: boolean
  beats: number
  correct: number
  wrong?: number
  score?: number
  rounds: number
  margin_ms: number
}
export type BeatBoard = {
  day?: string
  number?: number
  since?: string
  players: number
  entries: BeatEntry[]
  you: BeatEntry | null
}
export const BEAT_BOARD_RULE =
  "Each player's best game. Score: sketches where you beat Jev, minus wrong picks. Ties go to whoever was further ahead of Jev."
// Older servers sent no score; a missing wrong count means none were reported.
export const beatScore = (s: {
  beats: number
  wrong?: number
  score?: number
}) => s.score ?? s.beats - (s.wrong ?? 0)
export const beatTime = (t: number | null) =>
  t === null ? 'no correct guess' : `${(t / 1000).toFixed(1)} s`
const identity = () => ({ client_id: clientId() })
const roundPath = (game: string, round: number) =>
  `/beat/${encodeURIComponent(game)}/round/${round}`
export const beatApi = {
  create: (signal?: AbortSignal) =>
    request<{ game_id: string; rounds: number }>(
      '/beat',
      {
        ...identity(),
        test: process.env.NEXT_PUBLIC_JEVOODLE_TEST === '1' ? true : undefined,
      },
      undefined,
      signal,
    ),
  get: (game: string) =>
    request<BeatGame>(
      `/beat/${encodeURIComponent(game)}?${new URLSearchParams(identity())}`,
    ),
  start: (game: string, round: number) =>
    request<BeatStart>(`${roundPath(game, round)}/start`, identity()),
  buzz: (game: string, round: number, shown_ms: number) =>
    request<{ player_ms: number }>(`${roundPath(game, round)}/buzz`, {
      ...identity(),
      shown_ms,
    }),
  answer: (game: string, round: number, option_id: string | null) =>
    request<BeatAnswer>(`${roundPath(game, round)}/answer`, {
      ...identity(),
      option_id,
    }),
  board: (period: 'daily' | 'alltime', day?: string) =>
    request<BeatBoard>(
      `/leaderboard/beat/${period}?${new URLSearchParams({ ...identity(), ...(day ? { day } : {}) })}`,
    ),
}
// A failed stream reconnects with the last received time. The ownership read
// distinguishes a dropped connection from a missing or expired game.
export function watchBeat(
  game: string,
  round: number,
  onLook: (look: BeatLook) => void,
  onFailure: () => void,
) {
  let closed = false,
    since = -1,
    source: EventSource | undefined,
    retry: ReturnType<typeof setTimeout> | undefined
  const base =
    API_BASE === 'mock'
      ? process.env.NEXT_PUBLIC_JEVOODLE_MOCK_ORIGIN || ''
      : API_BASE.replace(/\/$/, '')
  function connect() {
    if (closed) return
    source = new EventSource(
      `${base}/v1${roundPath(game, round)}/looks?${new URLSearchParams({ ...identity(), since: String(since) })}`,
    )
    source.addEventListener('look', (event) => {
      if (closed) return
      try {
        const look: BeatLook = JSON.parse((event as MessageEvent).data)
        if (!Number.isFinite(look.t) || !Array.isArray(look.top3))
          throw new Error('Invalid look')
        if (look.t > since) {
          since = look.t
          onLook(look)
        }
      } catch {
        close()
        onFailure()
      }
    })
    source.onerror = () => {
      source?.close()
      if (closed) return
      void beatApi
        .get(game)
        .then(() => {
          if (!closed) retry = setTimeout(connect, 300)
        })
        .catch((error) => {
          if (closed) return
          if (error instanceof ApiError) {
            close()
            onFailure()
          } else retry = setTimeout(connect, 1000)
        })
    }
  }
  function close() {
    closed = true
    source?.close()
    clearTimeout(retry)
  }
  connect()
  return close
}
