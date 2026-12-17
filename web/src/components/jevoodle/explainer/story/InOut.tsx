'use client'
import { useRef, useState, type CSSProperties } from 'react'
import { Figure } from '../shared'
import {
  Action,
  answers,
  arrival,
  Jev,
  Odds,
  oddsText,
  Paper,
  usePlayOnce,
} from './parts'
export function InOut() {
  const [from, setFrom] = useState<{ label: string; p: number }[]>()
  const [previous, setPrevious] = useState(0)
  const [index, setIndex] = useState(0),
    ref = useRef<HTMLDivElement>(null)
  const { elapsed, replay } = usePlayOnce(ref, 1250),
    pitch = answers.movie.pitches[index]
  return (
    <div ref={ref}>
      <Figure
        id="in-out"
        alt={`You show Jev “${pitch.pitch}” and ask “${answers.movie.question}” with four possible answers. It returns ${oddsText(pitch.odds)}.`}
      >
        <div className="st-flow">
          <div className="st-flow-step">
            <span className="typ-caption">1</span>
            <h3 className="typ-regular">You show it something</h3>
            <Paper>
              <p className="typ-h5">“{pitch.pitch}”</p>
            </Paper>
            <Action
              onClick={() => {
                setFrom(pitch.odds)
                setPrevious(index)
                setIndex((index + 1) % answers.movie.pitches.length)
                replay()
              }}
            >
              Another pitch
            </Action>
          </div>
          <div className="st-arrow" aria-hidden="true">
            <span
              className="st-traveler"
              style={
                {
                  '--travel': Math.min(1, elapsed / 300),
                  opacity: elapsed < 300 ? 1 : 0,
                } as CSSProperties
              }
            />
          </div>
          <div className="st-flow-step">
            <span className="typ-caption">2</span>
            <h3 className="typ-regular">You ask, and list the answers</h3>
            <p className="typ-h6">{answers.movie.question}</p>
            <div className="st-labels">
              {pitch.odds.map((row) => (
                <span className="typ-small" key={row.label}>
                  {row.label}
                </span>
              ))}
            </div>
          </div>
          <div className="st-arrow st-arrow-jev" aria-hidden="true">
            <span
              className="st-traveler"
              style={
                {
                  '--travel': Math.max(0, Math.min(1, (elapsed - 300) / 300)),
                  '--shrink':
                    1 - Math.max(0, Math.min(1, (elapsed - 300) / 300)) * 0.67,
                  opacity:
                    elapsed >= 300 && elapsed < 600
                      ? 1 - Math.max(0, (elapsed - 500) / 100)
                      : 0,
                } as CSSProperties
              }
            />
            <Jev hop={Math.max(0, Math.min(1, (elapsed - 500) / 250))} />
          </div>
          <div className="st-flow-step">
            <span className="typ-caption">3</span>
            <h3 className="typ-regular">Every answer gets a number</h3>
            <Odds
              from={from}
              rows={elapsed < 600 && from ? from : pitch.odds}
              progress={elapsed >= 600 ? 1 : 0}
            />
          </div>
        </div>
        <p className="typ-h5 st-plain-words">
          <span
            style={
              elapsed < 600 ? { opacity: from ? 1 : 0 } : arrival(elapsed, 600)
            }
          >
            <strong>In plain words:</strong>{' '}
            {elapsed < 600
              ? answers.movie.pitches[previous].words
              : pitch.words}
          </span>
        </p>
      </Figure>
    </div>
  )
}
