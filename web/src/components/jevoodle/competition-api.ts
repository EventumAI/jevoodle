import { request, clientId, type Stroke } from './api'
export type ChallengeActivityItem = {
  challenge_id: string
  score: number
  friends: number
  best: { name: string; score: number }
  latest_at: string
}
export type ScoreRound = {
  word?: string
  outcome: string
  server_ms: number
  score: number
  score_reason?: string
  strokes?: Stroke[]
}
export type DailyResult = {
  rounds: ScoreRound[]
  score: number
  solved: number
  finished: boolean
  rank: number | null
}
export type Daily = {
  day: string
  number: number
  words: number
  resets_at: string
  played: boolean
  result: DailyResult | null
  streak: number
}
export type Entry = {
  entry_id: string | null
  player_hash: string
  rank: number
  name: string
  named: boolean
  score: number
  solved: number
  words: number
  mode: 'classic' | 'daily' | 'duel'
}
export type Board = {
  day?: string
  number?: number
  since?: string
  players: number
  entries: Entry[]
  you: Entry | null
}
export type Comparison = { word: string; creator: ScoreRound; you: ScoreRound }
export type ChallengeEntry = Omit<Entry, 'words' | 'mode' | 'entry_id'> & {
  creator?: boolean
  words?: number
  mode?: Entry['mode']
  entry_id?: string | null
}
export type Duel = Omit<Board, 'entries' | 'you'> & {
  entries: ChallengeEntry[]
  you: ChallengeEntry | null
  creator: string
  rounds: number
  deck: string
  icl: boolean
  score: number
  solved: number
  played: boolean
  compare?: Comparison[]
}
const identity = () => `client_id=${encodeURIComponent(clientId())}`
export const competition = {
  challenges: (savedId: string) =>
    request<{ challenges: ChallengeActivityItem[] }>(
      `/challenges?client_id=${encodeURIComponent(savedId)}`,
    ),
  daily: () => request<Daily>(`/daily?${identity()}`),
  board: (kind: 'daily' | 'alltime', day?: string) =>
    request<Board>(
      `/leaderboard/${kind}?${identity()}${day ? `&day=${encodeURIComponent(day)}` : ''}`,
    ),
  drawings: (id: string) =>
    request<{ rounds: ScoreRound[] }>(
      `/leaderboard/daily/entry/${encodeURIComponent(id)}?${identity()}`,
    ),
  player: () =>
    request<{
      name: string
      named: boolean
      streak: number
      days: number
      best: number
    }>(`/player?${identity()}`),
  name: (name: string) =>
    request<{ name: string; named: true }>('/player/name', {
      client_id: clientId(),
      name,
    }),
  reportName: (hash: string) =>
    request<{ ok: boolean }>(`/player/${encodeURIComponent(hash)}/report`, {}),
  create: (game_id: string) =>
    request<{ challenge_id: string }>('/challenge', {
      client_id: clientId(),
      game_id,
    }),
  duel: (id: string) =>
    request<Duel>(`/challenge/${encodeURIComponent(id)}?${identity()}`),
  report: (id: string) =>
    request<{ ok: boolean }>(`/challenge/${encodeURIComponent(id)}/report`, {}),
}
export const scoreGrid = (rounds: ScoreRound[]) =>
  Array.from({ length: 5 }, (_, i) => rounds[i])
    .map((r) =>
      r?.outcome !== 'won'
        ? '🟥'
        : r.server_ms < 5000
          ? '🟩'
          : r.server_ms <= 12000
            ? '🟨'
            : '🟧',
    )
    .join('')
