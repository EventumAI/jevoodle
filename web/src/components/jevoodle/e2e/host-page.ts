import type { Page } from '@playwright/test'

// Keep the CORS-approved localhost origin, but route both internal entry URLs
// and public navigation/prefetch URLs exactly as the standalone game host does.
export async function standaloneHost(page: Page) {
  await page.route('http://localhost:4310/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname.startsWith('/preview/draw/__mock/'))
      return route.fallback()
    if (
      url.pathname === '/preview/draw' ||
      url.pathname.startsWith('/preview/draw/')
    )
      url.pathname = url.pathname.slice('/preview/draw'.length) || '/'
    else if (
      url.pathname !== '/' &&
      !/^\/(daily|leaderboard|jev|s|c)(\/|$)/.test(url.pathname)
    )
      return route.fallback()
    const response = await route.fetch({
      url: url.toString(),
      headers: { ...route.request().headers(), host: 'www.jevoodle.com' },
      maxRedirects: 0,
    })
    await route.fulfill({ response })
  })
}
