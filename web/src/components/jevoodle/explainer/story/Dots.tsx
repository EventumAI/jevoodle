'use client'
import { useRef, useState } from 'react'
import { Figure, useReduced } from '../shared'
import { Action, answers, usePlayOnce } from './parts'

const data = answers.dots
// Walk from the upper-left dot to the closest unvisited dot each time.
const remaining = new Set(data.spots.map((_, i) => i))
const order: number[] = []
let current = data.spots.reduce(
  (best, point, i) =>
    point[0] ** 2 + point[1] ** 2 <
    data.spots[best][0] ** 2 + data.spots[best][1] ** 2
      ? i
      : best,
  0,
)
while (remaining.size) {
  order.push(current)
  remaining.delete(current)
  const [x, y] = data.spots[current]
  current = [...remaining].reduce((best, i) => {
    const distance = (n: number) =>
      (data.spots[n][0] - x) ** 2 + (data.spots[n][1] - y) ** 2
    return best === -1 || distance(i) < distance(best) ? i : best
  }, -1)
}

export function Dots() {
  const ref = useRef<HTMLDivElement>(null)
  const { elapsed, replay } = usePlayOnce(ref, 1800)
  const reduced = useReduced()
  const [counting, setCounting] = useState(false)
  const count = reduced
    ? data.count
    : counting
      ? Math.min(data.count, Math.floor((elapsed / 1800) * data.count))
      : 0
  return (
    <div ref={ref}>
      <Figure
        id="dots"
        alt={`A field of ${data.count} dots. Counting starts at the upper left and visits each nearest dot, labeling them from 1 to ${data.count}. Jev’s recorded answer was ${data.said}, one too many.`}
      >
        <div className="st-dots-paper">
          <div className="st-dots" aria-hidden="true">
            {data.spots.map(([x, y], i) => {
              const number = order.indexOf(i) + 1
              return (
                <span
                  className={`st-dot typ-small ${number <= count ? 'st-dot-counted' : ''}`}
                  style={{
                    width: `${((2 * data.radius) / data.size) * 100}%`,
                    height: `${((2 * data.radius) / data.size) * 100}%`,
                    left: `${(x / data.size) * 100}%`,
                    top: `${(y / data.size) * 100}%`,
                  }}
                  key={i}
                >
                  {number <= count ? number : ''}
                </span>
              )
            })}
          </div>
        </div>
        <div className="st-dots-controls">
          <p className="typ-h6">How many dots? Just glance.</p>
          <Action
            onClick={() => {
              setCounting(true)
              replay()
            }}
          >
            Count them
          </Action>
          <p className="typ-h6 st-dot-result" role="status">
            {count === data.count
              ? `There are ${data.count}. Jev said ${data.said}.`
              : '\u00a0'}
          </p>
        </div>
      </Figure>
    </div>
  )
}
