import 'server-only'
import { API_BASE } from './api'
import type { Daily } from './competition-api'
// The status contract requires a UUID. This all-zero placeholder is used
// only for preview reads, never game creation, names or a visitor identity.
export async function getDailyPreview(): Promise<
  Pick<Daily, 'day' | 'number' | 'resets_at'>
> {
  const base = API_BASE === 'mock' ? process.env.JEVOODLE_MOCK_ORIGIN : API_BASE
  const response = await fetch(
    `${base}/v1/daily?client_id=00000000-0000-0000-0000-000000000000`,
    {
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    },
  )
  if (!response.ok) throw new Error('The Daily preview could not load')
  const { day, number, resets_at } = await response.json()
  return { day, number, resets_at }
}
