import 'server-only'
import { cache } from 'react'
import { API_BASE } from './api'
import type { Duel } from './competition-api'
export const getChallenge = cache(async (id: string): Promise<Duel | null> => {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) return null
  const base = API_BASE === 'mock' ? process.env.JEVOODLE_MOCK_ORIGIN : API_BASE
  const response = await fetch(
    `${base}/v1/challenge/${encodeURIComponent(id)}`,
    { next: { revalidate: 60 }, signal: AbortSignal.timeout(15000) },
  )
  if (response.status === 404) return null
  if (!response.ok) throw new Error('Challenge could not load')
  return response.json()
})
