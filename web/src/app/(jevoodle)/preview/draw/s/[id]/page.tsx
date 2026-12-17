import { gameMetadata } from '@/components/jevoodle/metadata'
import { gameRobots } from '@/components/jevoodle/host'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getShare } from '@/components/jevoodle/share-server'
import { SharePage } from '@/components/jevoodle/SharePage'
import {
  publicShareUrl,
  shareTitle,
  SHARE_DESCRIPTION,
} from '@/components/jevoodle/sharing'
export const revalidate = 60
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>
}): Promise<Metadata> {
  const { id } = await params,
    data = await getShare(id)
  if (!data) return gameMetadata('This Jevoodle doodle is gone', `/s/${id}`)
  const label = shareTitle(data),
    title = label.includes('Jevoodle') ? label : `${label} · Jevoodle`,
    url = publicShareUrl(id),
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
      type: 'website',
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
  const { id } = await params,
    data = await getShare(id)
  if (!data) notFound()
  return <SharePage key={id} id={id} data={data} />
}
