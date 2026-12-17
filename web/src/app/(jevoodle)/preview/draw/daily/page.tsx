import { gameMetadata } from '@/components/jevoodle/metadata'
import { getDailyPreview } from '@/components/jevoodle/daily-preview'
import { Jevoodle } from '@/components/jevoodle/Jevoodle'
export async function generateMetadata() {
  const daily = await getDailyPreview()
  return gameMetadata(
    `Daily Jevoodle #${daily.number}`,
    '/daily',
    `/daily/opengraph-image?day=${daily.day}`,
  )
}
export default function Page() {
  return <Jevoodle initialScreen="daily" />
}
