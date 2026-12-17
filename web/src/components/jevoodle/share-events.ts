'use client'
import { API_BASE } from './api'
import type { ShareEvent } from './sharing'
export function shareEvent(id: string, event: ShareEvent) {
  const origin =
    API_BASE === 'mock'
      ? process.env.NEXT_PUBLIC_JEVOODLE_MOCK_ORIGIN
      : API_BASE
  if (!origin) return
  const url = `${origin}/v1/share/${encodeURIComponent(id)}/event`,
    body = JSON.stringify({ event })
  try {
    // A JSON string is sent as text/plain, avoiding a credentialed CORS
    // preflight. The event endpoint parses the JSON body regardless of MIME.
    if (navigator.sendBeacon?.(url, body)) return
    void fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
      credentials: 'omit',
    }).catch(() => {})
  } catch {
    /* Counting must never interrupt sharing. */
  }
}
