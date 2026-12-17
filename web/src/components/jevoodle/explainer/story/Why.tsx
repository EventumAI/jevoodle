'use client'
import { useRef } from 'react'
import { Figure } from '../shared'
import { answers, arrival, Paper, percent, usePlayOnce } from './parts'
export function Why() {
  const ref = useRef<HTMLDivElement>(null),
    { elapsed } = usePlayOnce(ref, 3000)
  const item = answers.which.examples[0],
    p = item.odds.find((r) => r.label === item.word)!.p
  return (
    <div ref={ref}>
      <Figure
        id="why"
        alt={`A ${item.word} doodle gets Cat, ${percent(p)}. Three follow-up questions, ‘Why?’, ‘But why?’ and ‘Come on, why?’, each receive the same ${percent(p)}. This exchange is an illustration, not Jev explaining itself.`}
      >
        <div className="st-why-layout">
          <div className="st-why-top">
            <Paper strokes={item.strokes} />
          </div>
          <div className="st-why-exchange">
            <p className="typ-h5">Cat, {percent(p)}</p>
            {['Why?', 'But why?', 'Come on, why?'].map((q, i) => (
              <div
                className="st-row"
                key={q}
                style={arrival(elapsed, (i + 1) * 800)}
              >
                <span className="typ-h6 st-with-jev">{percent(p)}</span>
                <span className="typ-small st-why-question">{q}</span>
              </div>
            ))}
          </div>
        </div>
      </Figure>
    </div>
  )
}
