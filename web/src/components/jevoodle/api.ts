import { PUBLIC_BASE, type PublicShare, type ShareRequest } from './sharing'
export type Stroke = { x: number[]; y: number[]; t: number[] }
export type Word = { id: string; label: string }
export type Ranked = Word & { p: number }
export type Odds = {
  ranked: Ranked[]
  target: { rank: number; p: number }
  confidence: number
  choice: string
}
export type Budget = 'ok' | 'low' | 'resting'
export type BudgetInfo = {
  budget_state?: Budget
  budget_scope?: 'network' | 'global' | 'provider'
  message?: string
  resets_at?: string
}
export type Status = BudgetInfo & {
  budget_state: Budget
  look_interval_ms: number
  icl_look_interval_ms: number
  decks: { id: string; name: string; size: number }[]
  model: string
}
export type GameRequest = {
  mode: 'classic' | 'teach' | 'challenge' | 'daily' | 'duel'
  deck: string
  icl: boolean
  client_id: string
  teach_id?: string
  challenge_id?: string
  test?: boolean
}
export type GameWaiting = {
  busy: true
  retry_ms?: number
  position: number
}
export type Game = BudgetInfo & {
  game_id: string
  game_token: string
  rounds: number
  icl: boolean
  ranked: boolean
  deck: Word[]
  question: string
  safety_questions: { id: string; label: string; text: string }[]
  look_interval_ms: number
  icl_look_interval_ms: number
  budget_state: Budget
}
export type LookRequest = {
  game_token: string
  round: number
  strokes: Stroke[]
  icl: boolean
  seq: number
}
export type Naughty = {
  flag: boolean
  category?: string
  label?: string
  p?: number
}
export type Reveal = {
  round: number
  word: Word
  labels: Word[]
  started_at: number
  duration_ms: number
}
export type GameTotals = {
  score?: number
  cost_usd: number
  looks?: number
  naughty_rounds?: number
  over?: boolean
}
export type Look = BudgetInfo & {
  seq: number
  words: Odds
  examples?: Odds
  judged_by: 'words' | 'examples'
  speak: { label: string } | null
  won: boolean
  written: { p: number; flag: boolean }
  naughty: Naughty
  safety: { id: string; p: number }[]
  ms_jev: number
  tokens: number
  cost_usd: number
  round: { looks: number; median_ms_jev: number; voided: boolean }
  game: GameTotals & { naughty_rounds: number; over: boolean }
  next_look_ms: number
  budget_state: Budget
}
export type Busy = { busy: true; next_look_ms: number }
export type Outcome = 'won' | 'timeout' | 'skipped'
export type EndRequest = {
  game_token: string
  round: number
  strokes: Stroke[]
  outcome: Outcome
  elapsed_ms: number
}
export type End = {
  score?: number
  server_ms?: number
  score_reason?: string
  game?: GameTotals
  naughty?: Naughty
  pool?: boolean
  pool_reason?: 'not_won' | 'safety' | 'drawing_changed' | 'test' | 'too_small'
  drawing_id: string | null
  stored: boolean
  reason?:
    | 'voided'
    | 'naughty'
    | 'writing'
    | 'too_small'
    | 'resting'
    | 'not_won'
    | 'safety'
    | 'drawing_changed'
}
export type Twin = {
  status: 'pending' | 'ready' | 'none' | 'failed'
  cost_usd?: number
  twin?: {
    drawing_id: string
    word: string
    strokes: Stroke[]
    similarity: number // Percentage, as returned by the live API.
    source: 'player' | 'quickdraw'
  }
}
export type TeachRequest = {
  client_id: string
  name: string
  examples: [Stroke[], Stroke[], Stroke[]]
}
export type Taught = { teach_id: string; name: string; examples?: Stroke[][] }
export type ApiErrorBody = BudgetInfo & { error: string; reason?: string }
export type AdminStats = Record<
  string,
  number | string | null | Record<string, unknown>
>
export const API_BASE =
  process.env.NEXT_PUBLIC_JEVOODLE_API ||
  'mock'
export function shareUrl() {
  return PUBLIC_BASE
}
export class ApiError extends Error {
  constructor(
    public status: number,
    public body: ApiErrorBody,
  ) {
    super(body.message || body.error)
  }
}
export async function request<T>(
  path: string,
  body?: unknown,
  token?: string,
  signal?: AbortSignal,
): Promise<T> {
  const controller = new AbortController()
  const abort = () => controller.abort(signal?.reason)
  signal?.addEventListener('abort', abort, { once: true })
  if (signal?.aborted) abort()
  const timeout = setTimeout(() => controller.abort(), 15000)
  try {
    controller.signal.throwIfAborted()
    if (API_BASE === 'mock')
      return (await (
        await import('./mock')
      ).mockRequest(path, body, controller.signal)) as T
    const response = await fetch(`${API_BASE.replace(/\/$/, '')}/v1${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    })
    if (!response.ok) {
      const error = await response
        .json()
        .catch(() => ({ error: 'unavailable' }))
      throw new ApiError(response.status, error)
    }
    if (response.status === 204) return undefined as T
    return (await response.json()) as T
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener('abort', abort)
  }
}
export const api = {
  share: (body: ShareRequest) =>
    request<{ share_id: string; kind: PublicShare['kind'] }>('/share', body),
  shared: (id: string) =>
    request<PublicShare>(`/share/${encodeURIComponent(id)}`),
  reportShare: (id: string) =>
    request<void>(`/share/${encodeURIComponent(id)}/report`, {}),
  status: () => request<Status>('/status'),
  game: (body: GameRequest, signal?: AbortSignal) =>
    request<Game | GameWaiting>(
      '/game',
      {
        ...body,
        reveal: 'round',
        test: process.env.NEXT_PUBLIC_JEVOODLE_TEST === '1' ? true : undefined,
      },
      undefined,
      signal,
    ),
  start: (game_token: string, round: number) =>
    request<Reveal>('/round/start', { game_token, round }),
  look: (body: LookRequest) => request<Look | Busy>('/look', body),
  end: (body: EndRequest) => request<End>('/round/end', body),
  twin: (id: string) => request<Twin>(`/twin/${encodeURIComponent(id)}`),
  report: (drawing_id: string, client_id: string) =>
    request<{ ok: boolean }>('/report', { drawing_id, client_id }),
  teach: (body: TeachRequest) => request<Taught>('/teach', body),
  taught: (id: string) =>
    request<{ name: string; examples: TeachRequest['examples'] }>(
      `/teach/${encodeURIComponent(id)}`,
    ),
  stats: (adminToken: string) =>
    request<AdminStats>('/admin/stats', undefined, adminToken),
}
let fallbackIdentity: string | undefined
export function clientId() {
  try {
    const previous = localStorage.getItem('jevoodle.client_id')
    if (previous && /^[0-9a-f-]{36}$/i.test(previous)) return previous
    const id = crypto.randomUUID()
    localStorage.setItem('jevoodle.client_id', id)
    return id
  } catch {
    return (fallbackIdentity ??= crypto.randomUUID())
  }
}
