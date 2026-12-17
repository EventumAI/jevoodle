import { Button } from '@/components/jevoodle/local/Button'
import { PUBLIC_BASE } from '@/components/jevoodle/sharing'
export default function Gone() {
  return (
    <section className="mx-auto w-full max-w-main px-margin py-section-large flex flex-col gap-6">
      <h1 className="typ-h1">This challenge is gone</h1>
      <Button href={PUBLIC_BASE}>Play Jevoodle</Button>
    </section>
  )
}
