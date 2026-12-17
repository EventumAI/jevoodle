'use client'
import { useRef, useState } from 'react'
import { Figure } from '../shared'
import {
  Action,
  answers,
  Jev,
  Odds,
  oddsText,
  Paper,
  usePlayOnce,
} from './parts'
export function Which() {
  const [index, setIndex] = useState(0),
    ref = useRef<HTMLDivElement>(null)
  const { elapsed } = usePlayOnce(ref, 800),
    item = answers.which.examples[index]
  return (
    <div ref={ref} className="st-question">
      <Figure
        id="which"
        alt={`A ${item.word} doodle. ${answers.which.question} Jev gives these four answers: ${oddsText(item.odds)}.`}
      >
        <div className="st-row">
          <h3 className="typ-h5">Which one?</h3>
        </div>
        <div className="st-question-body">
          <Paper strokes={item.strokes} />
          <div className="st-question-answer">
            <p className="typ-h6">{answers.which.question}</p>
            <div className="st-answer">
              <Jev />
              <Odds rows={item.odds} progress={elapsed > 0 ? 1 : 0} />
            </div>
            <div className="st-actions">
              <Action
                onClick={() => {
                  setIndex((index + 1) % answers.which.examples.length)
                }}
              >
                Another one
              </Action>
            </div>
          </div>
        </div>
        <p className="typ-small st-real-life">
          In real life: which team should handle this email?
        </p>
      </Figure>
    </div>
  )
}
