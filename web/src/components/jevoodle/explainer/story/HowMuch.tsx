'use client'
import { useRef, useState, type CSSProperties } from 'react'
import { Figure } from '../shared'
import { Action, answers, Jev, Paper, usePlayOnce } from './parts'
export function scoreReading(score: number) {
  const levels = answers.howmuch.levels.map((s) => s.toLowerCase()),
    nearest = Math.round(score)
  return `${score.toFixed(1)}: ${Math.abs(score - nearest) <= 0.10000001 ? levels[nearest] : `between ${levels[Math.floor(score)]} and ${levels[Math.ceil(score)]}`}`
}
export function HowMuch() {
  const [index, setIndex] = useState(0),
    ref = useRef<HTMLDivElement>(null)
  const { elapsed } = usePlayOnce(ref, 800),
    item = answers.howmuch.examples[index]
  return (
    <div ref={ref} className="st-question">
      <Figure
        id="howmuch"
        alt={`“${item.message}” ${answers.howmuch.question} Jev’s score is ${scoreReading(item.score)}. The four levels are ${answers.howmuch.levels.join(', ')}.`}
      >
        <div className="st-row">
          <h3 className="typ-h5">How much?</h3>
        </div>
        <div className="st-question-body">
          <Paper>
            <p className="typ-h5">“{item.message}”</p>
          </Paper>
          <div className="st-question-answer">
            <p className="typ-h6">{answers.howmuch.question}</p>
            <div className="st-answer st-score-answer">
              <Jev />
              <div className="st-stack">
                <div className="st-scale">
                  <span
                    className="st-marker-position"
                    style={
                      {
                        '--p': (elapsed > 0 ? item.score : 0) / 3,
                      } as CSSProperties
                    }
                  >
                    <span className="st-marker" />
                  </span>
                </div>
                <div className="st-levels">
                  {answers.howmuch.levels.map((level, i) => (
                    <span className="typ-small" key={level}>
                      {i}
                      <br />
                      {level}
                    </span>
                  ))}
                </div>
                <p className="typ-h6">{scoreReading(item.score)}</p>
              </div>
            </div>
            <div className="st-actions">
              <Action
                onClick={() => {
                  setIndex((index + 1) % answers.howmuch.examples.length)
                }}
              >
                Another one
              </Action>
            </div>
          </div>
        </div>
        <p className="typ-small st-real-life">
          In real life: how urgent is this request?
        </p>
      </Figure>
    </div>
  )
}
