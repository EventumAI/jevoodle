'use client'
import { useRef, useState } from 'react'
import { motion, useMotionValueEvent, useScroll } from 'motion/react'
import { MOTION } from '@/components/jevoodle/local/motion'
import { useReduced, Figure, Source } from './shared'

const steps = [
  ['Pen', 'You draw.', 'The page keeps the pen points and their timing.'],
  [
    'Strokes',
    'A new look when it changes.',
    'The page sends changed strokes, up to once every 250 ms.',
  ],
  [
    '280 × 280',
    'Eventum renders the picture.',
    'The server draws black strokes on a white PNG.',
  ],
  [
    'One request',
    'Several questions travel together.',
    'Which word? Is there writing? Is it rude? Jev evaluates the questions against the same picture.',
  ],
  [
    'Probabilities',
    'Jev returns numbers.',
    'A probability for each word. A confidence score. Answers to the safety questions.',
  ],
  [
    'Bars',
    'The answers become visible.',
    'The game displays the leading guesses as bars. Its code writes the speech bubble.',
  ],
  [
    'Game code',
    'Two top answers confirm a win.',
    'Your word must lead on two judged looks in a row. The server keeps time and awards points.',
  ],
]
export function Pipeline() {
  const ref = useRef<HTMLDivElement>(null)
  const reduced = useReduced()
  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ['start center', 'end center'],
  })
  const [stage, setStage] = useState(0)
  useMotionValueEvent(scrollYProgress, 'change', (value) =>
    setStage(Math.min(6, Math.floor(value * 7))),
  )
  return (
    <div ref={ref} className="ex-pipeline">
      <div className="ex-pipeline-sticky">
        <p className="typ-caption">Follow a look through the game</p>
        <h2 className="typ-h2">
          From pen
          <br />
          to probability.
        </h2>
        <Figure
          id="pipeline"
          alt="Pipeline: pen, strokes, Eventum's 280 by 280 PNG, one Jev request with several questions, returned probabilities, moving bars, then game code checks the win."
        >
          <ol className="ex-pipeline-nodes">
            {steps.map(([label], i) => (
              <li
                key={label}
                className={reduced || i <= stage ? 'ex-active' : ''}
              >
                <span className="typ-caption">
                  {String(i + 1).padStart(2, '0')}
                </span>
                <motion.span
                  className="typ-h6"
                  animate={{ x: !reduced && i === stage ? 8 : 0 }}
                  transition={{
                    duration: reduced ? 0 : MOTION.durations.fast / 1000,
                  }}
                >
                  {label}
                </motion.span>
                <span aria-hidden="true">
                  {reduced || i <= stage ? '●' : '○'}
                </span>
              </li>
            ))}
          </ol>
          <Source>Jevoodle request flow</Source>
        </Figure>
      </div>
      <div className="ex-pipeline-steps">
        {steps.map(([label, heading, body], i) => (
          <div className="ex-pipeline-step" key={label}>
            <span className="typ-caption">
              {String(i + 1).padStart(2, '0')} / {label}
            </span>
            <h3 className="typ-h4">{heading}</h3>
            <p className="typ-regular">{body}</p>
          </div>
        ))}
      </div>
    </div>
  )
}
