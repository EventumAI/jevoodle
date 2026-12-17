'use client'
import { useEffect, useState } from 'react'
import { useReducedMotion } from 'motion/react'
import { loadBeat, buzzTime, type BeatSketch } from './beat-data'
import { partial } from './strokes'
import { Sketch } from './Drawing'
import { Odds } from './Odds'
import { DatasetCredit } from './Results'
import { Speech, guessSpeech } from './Jev'
export function Demo() {
  const [sketches, setSketches] = useState<BeatSketch[]>([])
  const [index, setIndex] = useState(0),
    [time, setTime] = useState(0),
    [paused, setPaused] = useState(false)
  const reduced = useReducedMotion()
  useEffect(() => {
    const controller = new AbortController()
    loadBeat(controller.signal, 3)
      .then(setSketches)
      .catch(() => {})
    return () => controller.abort()
  }, [])
  const sketch = sketches[index]
  const duration = sketch ? Math.max(...sketch.strokes.flatMap((s) => s.t)) : 0
  useEffect(() => {
    if (!sketch || paused || reduced) return
    const start = performance.now()
    const timer = setInterval(() => {
      const elapsed = performance.now() - start
      setTime(Math.min(duration, elapsed))
      if (elapsed > duration + 1800) {
        setIndex((i) => (i + 1) % sketches.length)
        setTime(0)
      }
    }, 50)
    return () => clearInterval(timer)
  }, [sketch, duration, sketches.length, paused, reduced])
  const at = reduced ? duration : time
  const latest = sketch?.timeline.filter((t) => t.ms <= at).at(-1)?.odds
  const buzz = sketch ? buzzTime(sketch) : null
  const won = buzz !== null && at >= buzz + 250
  const speech = won
    ? guessSpeech(sketch.label, true)
    : latest && latest.confidence >= 0.5
      ? guessSpeech(latest.ranked[0].label)
      : 'A little ink. A few guesses.'
  return (
    <div className="jev-demo" data-testid="start-demo">
      <div className="jev-demo-heading">
        {sketch && !reduced && (
          <button
            className="typ-tiny"
            onClick={() => setPaused((p) => !p)}
            aria-label={paused ? 'Resume demo' : 'Pause demo'}
          >
            {paused ? 'Resume' : 'Pause'}
          </button>
        )}
      </div>
      <div className="jev-demo-stage">
        <div className="jev-demo-sketch">
          <Sketch
            strokes={sketch ? partial(sketch.strokes, at) : []}
            label="A real sketch replay"
          />
        </div>
        <div className="jev-demo-answers">
          <Speech text={speech} won={won} />
          <Odds
            data={latest}
            target={won ? sketch?.word || '' : ''}
            title="Jev’s guesses"
            judged={false}
          />
        </div>
      </div>
      <DatasetCredit />
    </div>
  )
}
