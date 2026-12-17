export default {
  env: {
    NEXT_PUBLIC_JEVOODLE_API: process.env.NEXT_PUBLIC_JEVOODLE_API || 'mock',
    NEXT_PUBLIC_JEVOODLE_MOCK_ORIGIN: '/preview/draw/__mock',
    JEVOODLE_MOCK_ORIGIN: 'http://127.0.0.1:4311',
  },
  experimental: { cpus: 2 },
  async rewrites() {
    return [
      { source: '/preview/draw/__mock/:path*', destination: 'http://127.0.0.1:4311/:path*' },
      { source: '/', destination: '/preview/draw' },
      { source: '/manifest.webmanifest', destination: '/jevoodle/manifest.webmanifest' },
      { source: '/favicon.ico', destination: '/jevoodle/icon.png' },
      { source: '/icon.png', destination: '/jevoodle/icon.png' },
      { source: '/apple-icon.png', destination: '/jevoodle/apple-icon.png' },
      ...['daily','leaderboard','jev','s','c','opengraph-image'].map(p => ({
        source: `/${p}/:path*`, destination: `/preview/draw/${p}/:path*`,
      })),
    ]
  },
}
