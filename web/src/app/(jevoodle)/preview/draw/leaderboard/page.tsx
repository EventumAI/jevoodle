import { gameMetadata } from '@/components/jevoodle/metadata'
import { Jevoodle } from '@/components/jevoodle/Jevoodle'
export const metadata = gameMetadata('Jevoodle leaderboards', '/leaderboard')
export default function Page() {
  return <Jevoodle initialScreen="leaderboard" />
}
