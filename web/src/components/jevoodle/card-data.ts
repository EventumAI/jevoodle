import type { Stroke, Outcome } from './api'
import {
  shareRound,
  type Lesson,
  type PublicRound,
  type PublicShare,
  type ShareRequest,
} from './sharing'
export type ShareResult = {
  word: string
  strokes: Stroke[]
  guesses: string[]
  elapsed: number
  cost?: number
  costScope?: 'total' | 'guesses'
  won: boolean
  outcome?: Outcome | 'voided'
  beat?: {
    player: number | null
    jev: number | null
    playerCorrect: boolean
  }
  lesson?: Lesson
  replay?: import('./Round').RoundResult
  request?: Omit<ShareRequest, 'client_id'>
}
export type ShareGame = {
  competition?: PublicShare
  rounds: ShareResult[]
  cost?: number
  costScope?: 'total' | 'guesses'
  request?: Omit<ShareRequest, 'client_id'>
}
export type Card = ShareResult | ShareGame
export const isGame = (card: Card): card is ShareGame => 'rounds' in card
const roundData = (r: ShareResult): PublicRound => ({
  word: r.word,
  strokes: r.strokes,
  trail: r.guesses,
  elapsed_ms: r.elapsed,
  outcome: r.outcome || (r.won ? 'won' : 'timeout'),
  cost_usd: r.cost,
})
export function toPublicCard(r: Card): PublicShare {
  if (isGame(r) && r.competition) return r.competition
  if (isGame(r))
    return {
      kind: 'game',
      rounds: r.rounds.map(roundData),
      cost_usd: r.cost,
    }
  const round = roundData(r)
  if (r.lesson)
    return {
      kind: r.lesson.kind,
      name: r.lesson.name,
      examples: r.lesson.examples,
      teach_id: r.lesson.teach_id,
      ...(r.lesson.kind === 'teach' ? { test: round } : round),
    }
  return {
    kind: r.beat ? 'beat' : 'doodle',
    ...round,
    beat: r.request?.beat,
  }
}
export function fromPublicCard(s: PublicShare): Card {
  if (
    s.kind === 'daily' ||
    s.kind === 'duel' ||
    (s.kind === 'beat' && s.verified)
  )
    return { rounds: [], competition: s }
  const convert = (r: PublicRound): ShareResult => ({
    word: r.word,
    strokes: r.outcome === 'voided' ? [] : r.strokes || [],
    guesses: r.trail || [],
    elapsed: r.elapsed_ms,
    cost: r.cost_usd,
    won: r.outcome === 'won',
    outcome: r.outcome,
  })
  if (s.kind === 'game') {
    const rounds = (Array.isArray(s.rounds) ? s.rounds : []).map(convert)
    return {
      rounds,
      cost:
        s.cost_usd ??
        (rounds.every((r) => r.cost !== undefined)
          ? rounds.reduce((n, r) => n + r.cost!, 0)
          : undefined),
    }
  }
  const result = convert(shareRound(s))
  if (s.kind === 'teach' || s.kind === 'challenge')
    result.lesson = {
      kind: s.kind,
      name: s.name || result.word,
      examples: s.examples || [],
      teach_id: s.teach_id || '',
    }
  if (s.beat) {
    result.word = s.beat.word
    result.beat = {
      player: s.beat.player_ms,
      jev: s.beat.jev_ms,
      playerCorrect: s.beat.player_correct,
    }
    result.won = s.beat.jev_ms !== null
  }
  return result
}
