'use client'
import { useRef, useState } from 'react'
import { path } from '../../strokes'
import { Figure } from '../shared'
import { Action, answers, grow, Jev, percent, usePlayOnce } from './parts'
const words = [
  'cat',
  'sun',
  'bicycle',
  'house',
  'flower',
  'tree',
  'cloud',
] as const
export function Where() {
  const [index, setIndex] = useState(0),
    ref = useRef<HTMLDivElement>(null)
  const { elapsed, replay } = usePlayOnce(ref, 800),
    word = words[index],
    box = answers.where.boxes[word]
  return (
    <div ref={ref} className="st-question">
      <Figure
        id="where"
        alt={`A 900 by 600 picture with a sun, cloud, house, tree, cat, bicycle and flower. Jev locates the ${word}: left ${percent(box.left)}, right ${percent(box.right)}, top ${percent(box.top)}, bottom ${percent(box.bottom)} of the picture.`}
      >
        <div className="st-row">
          <h3 className="typ-h5">Where is it?</h3>
        </div>
        <div className="st-question-body">
          <div className="st-scene st-paper">
            <svg viewBox="0 0 900 600" aria-hidden="true">
              {answers.where.parts.map((part) => (
                <g key={part.word}>
                  {part.strokes.map((stroke, i) => (
                    <path
                      key={i}
                      d={path(stroke)}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.25"
                      vectorEffect="non-scaling-stroke"
                      strokeLinecap="round"
                    />
                  ))}
                </g>
              ))}
              <rect
                x={box.left * 900}
                y={box.top * 600}
                width={(box.right - box.left) * 900}
                height={(box.bottom - box.top) * 600}
                fill="none"
                stroke="var(--ex-accent)"
                strokeWidth="3"
                vectorEffect="non-scaling-stroke"
                pathLength="1"
                strokeDasharray="1"
                strokeDashoffset={1 - grow(elapsed)}
              />
            </svg>
            {words.map((name, i) => {
              const b = answers.where.boxes[name]
              return (
                <button
                  key={name}
                  aria-label={`Ask about the ${name}`}
                  className="st-scene-hit"
                  style={{
                    left: `${b.left * 100}%`,
                    top: `${b.top * 100}%`,
                    width: `${(b.right - b.left) * 100}%`,
                    height: `${(b.bottom - b.top) * 100}%`,
                  }}
                  onClick={() => {
                    setIndex(i)
                    replay()
                  }}
                />
              )
            })}
          </div>
          <div className="st-question-answer">
            <p className="typ-h6">Where is the {word}?</p>
            <p className="typ-h6 st-with-jev">
              <Jev />
              Right there.
            </p>
            <div className="st-actions">
              <Action
                onClick={() => {
                  setIndex((index + 1) % words.length)
                  replay()
                }}
              >
                Another one
              </Action>
            </div>
          </div>
        </div>
        <p className="typ-small st-real-life">
          In real life: where is the damage on this car?
        </p>
      </Figure>
    </div>
  )
}
