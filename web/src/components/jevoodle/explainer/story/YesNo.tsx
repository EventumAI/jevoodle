'use client'
import { useRef, useState, type CSSProperties } from 'react'
import { Figure } from '../shared'
import { Action, answers, Jev, Paper, percent, usePlayOnce } from './parts'
export function YesNo() {
  const [index, setIndex] = useState(0),
    ref = useRef<HTMLDivElement>(null)
  const { elapsed } = usePlayOnce(ref, 800),
    item = answers.yesno.examples[index]
  return (
    <div ref={ref} className="st-question">
      <Figure
        id="yesno"
        alt={`The message is “${item.message}” Asked “${answers.yesno.question}” Jev answers ${percent(item.p)} yes on a scale from No to Yes.`}
      >
        <div className="st-row">
          <h3 className="typ-h5">Yes or no?</h3>
        </div>
        <div className="st-question-body">
          <Paper>
            <p className="typ-h5">“{item.message}”</p>
          </Paper>
          <div className="st-question-answer">
            <p className="typ-h6">{answers.yesno.question}</p>
            <div className="st-answer st-scale-answer">
              <Jev />
              <div className="st-stack">
                <div className="st-scale">
                  <span
                    className="st-marker-position"
                    style={{ '--p': elapsed > 0 ? item.p : 0 } as CSSProperties}
                  >
                    <span className="st-marker" />
                  </span>
                </div>
                <div className="st-row typ-small">
                  <span>No</span>
                  <span>Yes</span>
                </div>
                <p className="typ-h4">{percent(item.p)} yes</p>
              </div>
            </div>
            <div className="st-actions">
              <Action
                onClick={() => {
                  setIndex((index + 1) % answers.yesno.examples.length)
                }}
              >
                Another one
              </Action>
            </div>
          </div>
        </div>
        <p className="typ-small st-real-life">
          In real life: is this customer asking for a refund?
        </p>
      </Figure>
    </div>
  )
}
