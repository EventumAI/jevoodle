import type { Metadata } from 'next'
import { PUBLIC_BASE } from './sharing'
import { gameRobots } from './host'
export const GAME_DESCRIPTION =
  'Draw. Jev guesses while you draw. Play Jevoodle, try the Daily puzzle or challenge a friend.'
export function gameMetadata(
  title = 'Jevoodle',
  pathname = '',
  imagePath = '/opengraph-image',
): Metadata {
  const image = {
    url: PUBLIC_BASE + imagePath,
    width: 1200,
    height: 630,
    alt: title,
  }
  return {
    title: { absolute: title },
    description: GAME_DESCRIPTION,
    robots: gameRobots,
    alternates: { canonical: PUBLIC_BASE + pathname },
    openGraph: {
      title,
      description: GAME_DESCRIPTION,
      siteName: 'Jevoodle',
      type: 'website',
      url: PUBLIC_BASE + pathname,
      images: [image],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description: GAME_DESCRIPTION,
      images: [image],
    },
  }
}
