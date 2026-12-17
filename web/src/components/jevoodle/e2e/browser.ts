import { test as base } from '@playwright/test'
export * from '@playwright/test'

// Optional test-environment workaround for Playwright's frozen Ubuntu 20.04
// WebKit port: its H.264 capability query hangs the web process. This exercises
// the product's unsupported-encoder path. It never changes production code or
// runs on a normal Safari/WebKit installation. Export tests explicitly skip.
export const test = base.extend<{ videoRuntime: void }>({
  videoRuntime: [
    async ({ page, browserName }, use) => {
      if (
        browserName === 'webkit' &&
        process.env.JEVOODLE_WEBKIT_NO_ENCODER === '1'
      )
        await page.addInitScript(() => {
          Object.defineProperty(window, 'VideoEncoder', {
            value: undefined,
            configurable: true,
          })
          Object.defineProperty(window, 'MediaRecorder', {
            value: undefined,
            configurable: true,
          })
        })
      await use()
      // Public links prefetch through the standalone-host route. Dispose those
      // handlers before closing the page so an unfinished prefetch is harmless.
      await page.unrouteAll({ behavior: 'ignoreErrors' })
    },
    { auto: true },
  ],
})
