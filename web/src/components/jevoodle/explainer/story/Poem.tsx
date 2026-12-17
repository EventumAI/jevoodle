'use client'
import { useRef } from 'react'
import { Figure } from '../shared'
import { Paper, usePlayOnce } from './parts'
export function Poem() {
  const ref = useRef<HTMLDivElement>(null),
    { elapsed } = usePlayOnce(ref, 3000)
  return (
    <div ref={ref}>
      <Figure
        id="poem"
        alt="A page titled ‘A poem about my cat’, by Jev. The lines remain empty. A caret blinks five times, then stays. Jev does not write poems."
      >
        <Paper className="st-poem">
          <p className="typ-h5">A poem about my cat</p>
          <p className="typ-small">by Jev</p>
          <div aria-hidden="true" className="st-ruled">
            <span
              className="typ-h5"
              style={{
                opacity:
                  elapsed >= 3000 || Math.floor(elapsed / 300) % 2 === 0
                    ? 1
                    : 0,
              }}
            >
              │
            </span>
          </div>
        </Paper>
      </Figure>
    </div>
  )
}
