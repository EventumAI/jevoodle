import { gameMetadata } from '@/components/jevoodle/metadata'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { Jevoodle } from '@/components/jevoodle/Jevoodle'
import { getChallenge } from '@/components/jevoodle/challenge-server'
import { PUBLIC_BASE, SHARE_DESCRIPTION } from '@/components/jevoodle/sharing'
import { gameRobots } from '@/components/jevoodle/host'
export const revalidate = 60
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>
}): Promise<Metadata> {
  const { id } = await params,
    d = await getChallenge(id)
  if (!d) return gameMetadata('This Jevoodle challenge is gone', `/c/${id}`)
  const title = `${d.creator || 'A friend'} challenges you: ${d.score.toLocaleString('en-US')} points · Jevoodle`,
    url = `${PUBLIC_BASE}/c/${id}`,
    image = {
      url: `${url}/opengraph-image`,
      width: 1200,
      height: 630,
      alt: title,
    }
  return {
    title: { absolute: title },
    description: SHARE_DESCRIPTION,
    robots: gameRobots,
    alternates: { canonical: url },
    openGraph: {
      siteName: 'Jevoodle',
      title,
      description: SHARE_DESCRIPTION,
      url,
      images: [image],
    },
    twitter: {
      card: 'summary_large_image',
      site: '@EventumAI',
      title,
      description: SHARE_DESCRIPTION,
      images: [image],
    },
  }
}
export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  if (!(await getChallenge(id))) notFound()
  return <Jevoodle initialScreen="duel" challengeId={id} />
}
