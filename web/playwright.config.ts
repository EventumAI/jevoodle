import { defineConfig, devices } from '@playwright/test'
export default defineConfig({
  testDir: './src/components/jevoodle/e2e',
  testMatch: [/jevoodle\.(share\.|competition\.|challenge\.|beat\.|waiting\.|start\.)?spec\.ts$/, /public-smoke\.spec\.ts$/],
  outputDir: '/tmp/jevoodle-public-check/results',
  workers: 1, retries: 0, reporter: 'line',
  use: { baseURL: 'http://localhost:4310', trace: 'off', video: 'off', screenshot: 'off' },
  webServer: { command: 'pnpm start --port 4310', url: 'http://localhost:4310', reuseExistingServer: false, timeout: 120000 },
  projects: [390,1440].map(width => ({ name: `chromium-${width}`, use: {
    ...devices['Desktop Chrome'], viewport: { width, height: width === 390 ? 844 : 900 },
  } })),
})
