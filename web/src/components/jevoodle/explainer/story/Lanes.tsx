'use client'
import { useRef } from 'react'
import { Figure } from '../shared'
import { Again, answers, arrival, Jev, Paper, usePlayOnce } from './parts'

export function Lanes() {
  const ref = useRef<HTMLDivElement>(null)
  const { elapsed, replay } = usePlayOnce(ref, 4500)
  const fish = answers.flash.find((d) => d.word === 'fish')!
  return (
    <div ref={ref}>
      <Figure
        id="lanes"
        alt="System 1 answers ‘A fish’ after 0.3 seconds, then is done. Jev works in this fast lane. System 2 works through dates, flights, beds, budget and who’s vegetarian, finishing after 4.5 seconds."
      >
        <div className="st-lanes">
          <div className="st-lane st-lane-fast">
            <p className="typ-small st-lane-sticker">
              <Jev />
              Jev works here
            </p>
            <div className="st-row">
              <h4 className="typ-h5">System 1</h4>
              <span className="typ-small st-tag">Fast</span>
            </div>
            <Paper strokes={fish.strokes} />
            <p className="typ-h6">What’s this?</p>
            <p className="typ-h3" style={arrival(elapsed, 300)}>
              A fish.
            </p>
            <p
              className="typ-small st-lane-status"
              style={arrival(elapsed, 300)}
            >
              Done.
            </p>
          </div>
          <div className="st-lane">
            <div className="st-row">
              <h4 className="typ-h5">System 2</h4>
              <span className="typ-small st-tag">Slow</span>
            </div>
            <p className="typ-h6">“Plan a week in Rome for five people.”</p>
            <ul className="st-checks">
              {['Dates', 'Flights', 'Beds', 'Budget', 'Who’s vegetarian?'].map(
                (word, i) => (
                  <li className="typ-small" key={word}>
                    <span className="st-check-box" aria-hidden="true">
                      <span style={arrival(elapsed, (i + 1) * 850)}>✓</span>
                    </span>
                    {word}
                  </li>
                ),
              )}
            </ul>
            <p className="typ-small st-lane-status">
              {elapsed >= 4430 ? 'Done, at last.' : 'Still working…'}
            </p>
          </div>
        </div>
        <Again replay={replay} />
      </Figure>
    </div>
  )
}
