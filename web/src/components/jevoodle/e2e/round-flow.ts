import { expect, type Page } from '@playwright/test'

// The word is revealed only after three visible seconds. Test drawings must
// wait for the active canvas, rather than spending that time drawing on a cover.
export async function waitForRound(page: Page) {
  // A player has to be looking at this page for its countdown to advance.
  await page.bringToFront()
  await expect(
    page.getByRole('region', { name: 'Drawing round', exact: true }),
  ).toHaveAttribute('data-phase', 'playing', { timeout: 15000 })
}
