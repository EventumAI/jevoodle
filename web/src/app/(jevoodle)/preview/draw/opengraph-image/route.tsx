import { previewImage } from '@/components/jevoodle/preview-image'
export const runtime = 'nodejs'
export const dynamic = 'force-static'
export async function GET() {
  return previewImage()
}
