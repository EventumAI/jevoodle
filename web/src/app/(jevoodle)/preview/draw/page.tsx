import { gameMetadata } from '@/components/jevoodle/metadata'
import { Jevoodle } from '@/components/jevoodle/Jevoodle'
export const metadata = gameMetadata(
  'Jevoodle: draw, and Jev guesses while you draw',
)
export default function DrawPreview() {
  return <Jevoodle />
}
