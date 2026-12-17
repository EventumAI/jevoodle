import { dailyPreviewAge } from '@/components/jevoodle/preview-time'
import { previewImage } from '@/components/jevoodle/preview-image'
import { getDailyPreview } from '@/components/jevoodle/daily-preview'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export async function GET() {
  const daily = await getDailyPreview()
  return previewImage({
    number: daily.number,
    maxAge: dailyPreviewAge(daily.resets_at),
  })
}
