'use client'

import { useEffect, useRef, useState } from 'react'
import { motion, useInView } from 'motion/react'
import { Button } from '@/components/jevoodle/local/Button'
import { MOTION } from '@/components/jevoodle/local/motion'
import { Sketch } from '../Drawing'
import { partial } from '../strokes'
import { normalizeSketch, type MeasuredSketch } from '../beat-data'
import recording from './data/replay.json'
import { useReduced, Dataset, Figure, Source } from './shared'
import { Doodle, Jev, Odds, usePlayOnce } from './story/parts'

const sketch = normalizeSketch(recording as MeasuredSketch)
const end = Math.max(recording.duration_ms, sketch.timeline.at(-1)!.ms)
export function Replay({ plain = false }: { plain?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const visible = useInView(ref, { amount: plain ? 0.4 : 0.15 })
  const reduced = useReduced()
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(true)
  const plainClock = usePlayOnce(ref, end, !plain || !playing)
  const [tabVisible, setTabVisible] = useState(true)
  const active = useRef(false)
  active.current = visible && tabVisible && playing && !reduced && time < end
  useEffect(() => {
    const update = () => setTabVisible(!document.hidden)
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])
  useEffect(() => {
    if (plain || !visible || !tabVisible || !playing || reduced || time >= end)
      return
    let frame = 0
    let previous = performance.now()
    const tick = (now: number) => {
      if (!active.current) return
      const delta = now - previous
      previous = now
      setTime((t) => Math.min(end, t + delta))
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
    // Clock resumes from the existing playhead after offscreen or explicit pause.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, tabVisible, playing, reduced, time >= end])
  const at = reduced ? end : plain ? plainClock.elapsed : time
  const looks = sketch.timeline.filter((t) => t.ms <= at)
  const look = looks.at(-1)
  const best = look?.odds.ranked[0]
  return (
    <div
      ref={ref}
      className={`ex-replay ${plain ? 'st-replay' : ''}`}
      data-replay
      data-replay-state={
        reduced
          ? 'final'
          : at >= end
            ? 'ended'
            : playing && visible
              ? 'playing'
              : 'paused'
      }
    >
      <div className={`ex-replay-top ${plain ? '' : 'typ-caption'}`}>
        <span className={plain ? 'typ-h6' : undefined}>
          {plain
            ? 'Jev’s real guesses, as this was drawn'
            : "Jev's recorded answers for this sketch"}
        </span>
        <span className="ex-replay-tag typ-caption">Real recording</span>
      </div>
      <Figure
        id="replay"
        alt={
          plain
            ? `One recorded bicycle doodle. Jev’s final guesses are ${sketch.timeline
                .at(-1)!
                .odds.ranked.map((r) => `${r.label} ${Math.round(r.p * 100)}%`)
                .join(
                  ', ',
                )}. The top three answers are shown as the doodle is drawn.`
            : 'One recorded bicycle sketch, drawn with its original timing. At the last recorded look, bicycle has 59%, see saw 19%, and dumbbell 6%. The bars show the top three answers, not all options.'
        }
      >
        <div className="ex-replay-grid">
          <div className="ex-drawing-panel">
            {!plain && (
              <span className="typ-caption ex-canvas-label">The sketch</span>
            )}
            {plain ? (
              <Doodle
                strokes={partial(sketch.strokes, at)}
                frame={sketch.strokes}
                label="A bicycle doodle replayed from the Quick, Draw! dataset"
              />
            ) : (
              <Sketch
                strokes={partial(sketch.strokes, at)}
                label="A bicycle drawing replayed from the Quick, Draw! dataset"
              />
            )}
            <div className="typ-tiny ex-canvas-bottom">
              {!plain && <span>Original pen timing</span>}
              <span>{(at / 1000).toFixed(2)} s</span>
            </div>
          </div>
          <div className="ex-guesses">
            <div className="ex-look-count">
              <span className="typ-caption">
                {plain ? 'Guesses so far' : 'Looks so far'}
              </span>
              <span className="typ-h2" data-look-count>
                {looks.length.toString().padStart(2, '0')}
              </span>
            </div>
            <div className={plain ? 'st-replay-speaker' : undefined}>
              {plain && <Jev />}
              <motion.div
                key={best?.id || 'start'}
                className="ex-speech typ-h5"
                initial={reduced || plain ? false : { opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{
                  duration: reduced || plain ? 0 : MOTION.durations.microSec,
                }}
              >
                {best
                  ? `Is it ${best.label === 'apple' ? 'an' : 'a'} ${best.label}?`
                  : 'A few lines. A first guess.'}
              </motion.div>
            </div>
            {!plain && (
              <p className="typ-tiny ex-muted">
                Game-written bubble from the recorded top answer. Jev does not
                write text.
              </p>
            )}
            {plain ? (
              <div className="st-replay-odds">
                <div style={{ visibility: look ? 'visible' : 'hidden' }}>
                  <Odds
                    quick
                    rows={look?.odds.ranked || sketch.timeline[0].odds.ranked}
                  />
                </div>
                {!look && (
                  <p className="typ-small st-waiting">
                    Waiting for the first guess
                  </p>
                )}
              </div>
            ) : (
              <div className="ex-odds" aria-hidden="true">
                {(
                  look?.odds.ranked || [
                    {
                      id: 'waiting',
                      label: 'Waiting for the first look',
                      p: 0,
                    },
                  ]
                ).map((word) => (
                  <div key={word.id} className="ex-odds-row">
                    <div className="typ-small ex-row">
                      <span>{word.label}</span>
                      <span>{Math.round(word.p * 100)}%</span>
                    </div>
                    <span className="ex-bar-track ex-recorded-track">
                      <motion.span
                        className="ex-bar-fill"
                        style={{ transformOrigin: 'left' }}
                        initial={false}
                        animate={{ scaleX: word.p }}
                        transition={{
                          duration: reduced ? 0 : MOTION.durations.fast / 1000,
                        }}
                      />
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </Figure>
      <div className="ex-replay-controls">
        {!reduced && (
          <Button
            variant="secondary"
            iconPosition="none"
            className="ex-control"
            onClick={() => {
              if (at >= end) {
                if (plain) plainClock.replay()
                setTime(0)
                setPlaying(true)
              } else setPlaying((p) => !p)
            }}
          >
            {at >= end
              ? plain
                ? 'Play again'
                : 'Replay sketch'
              : playing
                ? plain
                  ? 'Pause'
                  : 'Pause replay'
                : plain
                  ? 'Resume'
                  : 'Resume replay'}
          </Button>
        )}
        {!reduced && (
          <label className="ex-scrub typ-tiny">
            <span className={plain ? 'st-sr' : undefined}>Replay position</span>
            <input
              aria-label="Replay position"
              type="range"
              min="0"
              max={end}
              value={at}
              onChange={(e) => {
                setPlaying(false)
                if (plain) plainClock.seek(Number(e.target.value))
                setTime(Number(e.target.value))
              }}
            />
          </label>
        )}
        {reduced && (
          <p className="typ-small">
            {plain
              ? 'The finished doodle, with Jev’s last guesses.'
              : 'Reduced motion: finished sketch and final recorded answers.'}
          </p>
        )}
      </div>
      {!plain && (
        <Source>
          Beat Jev, the game mode with recorded guesses · December 10, 2026 ·
          jev-1.14.0
        </Source>
      )}
      <Dataset />
    </div>
  )
}
