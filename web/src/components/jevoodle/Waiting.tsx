import { useEffect, useRef } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { Button } from '@/components/jevoodle/local/Button'
import { JevMark } from './Jev'
import type { WaitingState } from './admission'
export function Waiting({
  state,
  onLeave,
}: {
  state: WaitingState
  onLeave: () => void
}) {
  return (
    <section
      className="jev-waiting flex flex-col gap-8"
      aria-label="Waiting for a game"
    >
      <div className="flex flex-col gap-5">
        <JevMark />
        <h2 className="typ-h1 text-balance">You&apos;re in line</h2>
        <p
          className="typ-super jev-waiting-position"
          aria-live="polite"
          aria-atomic="true"
          data-testid="waiting-position"
        >
          <span className="sr-only">Your place in line: </span>#
          {state.position.toLocaleString('en-US')}
        </p>
      </div>
      <div className="flex flex-col gap-4">
        <p className="typ-large text-pretty">
          Jev is guessing doodles for a lot of players right now. Your game
          starts on its own when it&apos;s your turn.
        </p>
        {state.mode === 'daily' && (
          <p className="typ-small text-pretty">
            Your Daily hasn&apos;t started yet, so waiting doesn&apos;t use it.
          </p>
        )}
        {state.mode === 'duel' && (
          <p className="typ-small text-pretty">
            Your friend&apos;s challenge is saved and waiting for you.
          </p>
        )}
      </div>
      <div className="flex flex-col gap-4">
        <p className="typ-small" role="status">
          {state.reconnecting ? 'Reconnecting...' : ''}
        </p>
        <p className="typ-small">Keep this page open to hold your place.</p>
        <Button variant="secondary" className="self-start" onClick={onLeave}>
          Leave the line
        </Button>
      </div>
    </section>
  )
}

// Mounted only during admission, inside Suspense so static pages stay static.
export function AdmissionRouteGuard({ onLeave }: { onLeave: () => void }) {
  const route = usePathname() + '?' + useSearchParams().toString()
  const initialRoute = useRef(route)
  useEffect(() => {
    if (route !== initialRoute.current) onLeave()
  }, [route, onLeave])
  return null
}
