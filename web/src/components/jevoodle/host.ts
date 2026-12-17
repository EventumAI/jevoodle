export const JEVOODLE_HOSTS = new Set(['www.jevoodle.com', 'jevoodle.com'])
export const jevoodleHost = (host: string | null) =>
  JEVOODLE_HOSTS.has((host || '').split(':')[0].toLowerCase())
// Indexed on Vercel production builds since the December 17, 2026 launch.
// NEXT_PUBLIC_JEVOODLE_INDEX=1 forces it on anywhere, =0 turns it off.
export const INDEX_GAME =
  process.env.NEXT_PUBLIC_JEVOODLE_INDEX === '1' ||
  (process.env.NEXT_PUBLIC_JEVOODLE_INDEX !== '0' &&
    process.env.VERCEL_ENV === 'production')
export const gameRobots = {
  index: INDEX_GAME,
  follow: INDEX_GAME,
  googleBot: { index: INDEX_GAME, follow: INDEX_GAME },
}
// The game has no consent-gated trackers. Blob media is needed only for the
// player's local replay preview; nothing is uploaded by video export.
const apiOrigin =
  process.env.NEXT_PUBLIC_JEVOODLE_API &&
  process.env.NEXT_PUBLIC_JEVOODLE_API !== 'mock'
    ? new URL(process.env.NEXT_PUBLIC_JEVOODLE_API).origin
    : 'http://localhost:8080'
export const GAME_CSP = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''} https://va.vercel-scripts.com`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://cdn.sanity.io",
  "font-src 'self'",
  "media-src 'self' blob:",
  `connect-src 'self' ${apiOrigin} https://va.vercel-scripts.com https://vitals.vercel-insights.com`,
  "worker-src 'self' blob:",
  "frame-ancestors 'self'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ')
