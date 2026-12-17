import type { Metadata } from 'next'
import { gameMetadata } from '../metadata'
const title = 'Meet Jev: the model behind Jevoodle'
const description =
  'Watch a real sketch draw itself as Jev guesses. See how probabilities, quick looks and tiny costs power Jevoodle, built by Eventum.'
const storyDescription =
  'What is Jev? A hands-on guide in plain words: what goes in, what comes out, how it differs from a chatbot, what it can’t do, and how it powers Jevoodle.'
export function explainerMetadata(option: 'a' | 'b' | 'c'): Metadata {
  const suffix = option === 'a' ? '' : `/${option}`
  const base = gameMetadata(
    option === 'a'
      ? title
      : `${title} | ${option === 'b' ? 'Under the hood' : 'Sketchbook'}`,
    `/jev${suffix}`,
    '/jevoodle/explainer/preview.png',
  )
  return {
    ...base,
    description: option === 'a' ? storyDescription : description,
    openGraph: {
      ...base.openGraph,
      description: option === 'a' ? storyDescription : description,
    },
    twitter: {
      ...base.twitter,
      description: option === 'a' ? storyDescription : description,
    },
    ...(option === 'a'
      ? {}
      : {
          robots: {
            index: false,
            follow: false,
            googleBot: { index: false, follow: false },
          },
        }),
  }
}
