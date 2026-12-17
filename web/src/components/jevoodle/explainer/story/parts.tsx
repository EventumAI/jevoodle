'use client'

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
  type ReactNode,
  type ButtonHTMLAttributes,
} from 'react'
import { useInView } from 'motion/react'
import { MOTION } from '@/components/jevoodle/local/motion'
import { JevMark } from '../../Jev'
import { path } from '../../strokes'
import type { Stroke } from '../../api'
import { useReduced } from '../shared'
import answers from '../data/answers.json'

export { answers }
export const percent = (p: number) => `${Math.round(p * 100)}%`
export const capital = (s: string) => s[0].toUpperCase() + s.slice(1)
export const oddsText = (rows: { label: string; p: number }[]) =>
  rows.map((r) => `${capital(r.label)} ${percent(r.p)}`).join(', ')

export function usePlayOnce(
  ref: RefObject<HTMLElement | null>,
  ms: number,
  paused = false,
) {
  const reduced = useReduced()
  const visible = useInView(ref, { amount: 0.4 })
  const [elapsed, setElapsed] = useState(ms)
  const [run, setRun] = useState(0)
  const clock = useRef(0)
  useEffect(() => {
    clock.current = 0
    setElapsed(reduced ? ms : 0)
  }, [ms, reduced])
  useEffect(() => {
    if (reduced || !visible || paused) return
    let frame = 0
    let previous: number | undefined
    const tick = (now: number) => {
      if (document.hidden) previous = undefined
      else {
        if (previous !== undefined) {
          clock.current = Math.min(ms, clock.current + now - previous)
        }
        previous = now
        setElapsed(clock.current)
      }
      if (clock.current < ms) frame = requestAnimationFrame(tick)
    }
    const visibility = () => {
      previous = undefined
    }
    document.addEventListener('visibilitychange', visibility)
    frame = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [visible, reduced, ms, run, paused])
  const seek = useCallback((time: number) => {
    clock.current = time
    setElapsed(time)
    setRun((n) => n + 1)
  }, [])
  const replay = useCallback(() => seek(0), [seek])
  return { elapsed: reduced ? ms : elapsed, replay, seek }
}

export function Action({
  children,
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={`st-action typ-small ${className}`}
      {...props}
    >
      {children}
    </button>
  )
}

export function Again({ replay }: { replay: () => void }) {
  return (
    <Action className="st-again" onClick={replay}>
      Play it again
    </Action>
  )
}

export function Jev({ hop = 0 }: { hop?: number }) {
  return (
    <span
      className="st-jev"
      style={{ transform: `translateY(${-Math.sin(hop * Math.PI) * 10}px)` }}
    >
      <JevMark />
    </span>
  )
}

export function Doodle({
  strokes,
  frame = strokes,
  label = 'Doodle',
}: {
  strokes: Stroke[]
  frame?: Stroke[]
  label?: string
}) {
  const xs = frame.flatMap((s) => s.x)
  const ys = frame.flatMap((s) => s.y)
  const minX = Math.min(...xs, 1000)
  const minY = Math.min(...ys, 1000)
  const width = Math.max(1, Math.max(...xs, 0) - minX)
  const height = Math.max(1, Math.max(...ys, 0) - minY)
  const margin = Math.max(width, height) * 0.12
  return (
    <svg
      className="jev-sketch"
      viewBox={`${minX - margin} ${minY - margin} ${width + 2 * margin} ${height + 2 * margin}`}
      role="img"
      aria-label={label}
    >
      {strokes.map((stroke, i) => (
        <path
          key={i}
          d={path(stroke)}
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </svg>
  )
}

export function Paper({
  children,
  strokes,
  frame,
  className = '',
}: {
  children?: ReactNode
  strokes?: Stroke[]
  frame?: Stroke[]
  className?: string
}) {
  return (
    <div className={`st-paper ${className}`}>
      {strokes ? <Doodle strokes={strokes} frame={frame} /> : children}
    </div>
  )
}

export function Odds({
  rows,
  progress = 1,
  from,
  quick = false,
}: {
  rows: { label: string; p: number }[]
  progress?: number
  from?: { label: string; p: number }[]
  quick?: boolean
}) {
  const max = Math.max(...rows.map((r) => r.p))
  return (
    <div className="st-odds">
      {rows.map((row, i) => (
        <div className="st-odds-row" key={i}>
          <span className="typ-small">{capital(row.label)}</span>
          <span className="st-track">
            <span
              style={{
                transform: `scaleX(${row.p * progress + (from?.[i]?.p ?? 0) * (1 - progress)})`,
                background: row.p === max ? 'var(--ex-accent)' : '#9791a7',
                transition: `transform ${quick ? MOTION.durations.microSec * 1000 : MOTION.durations.hero}ms ${MOTION.ease.out}`,
              }}
            />
          </span>
          <span className="typ-small st-percent">{percent(row.p)}</span>
        </div>
      ))}
    </div>
  )
}

export const grow = (elapsed: number, delay = 0) =>
  Math.max(0, Math.min(1, (elapsed - delay) / MOTION.durations.hero))

export function arrival(elapsed: number, at: number, resting = 0) {
  const progress = Math.min(
    1,
    Math.max(0, (elapsed - at) / (MOTION.durations.microSec * 1000)),
  )
  const eased = 1 - (1 - progress) ** 3
  return {
    opacity: resting + (1 - resting) * eased,
    transform: `translateY(${(1 - eased) * 6}px) scale(${0.96 + eased * 0.04})`,
  }
}

export function Heading({
  number,
  eyebrow,
  title,
  children,
}: {
  number: number
  eyebrow: string
  title: string
  children?: ReactNode
}) {
  return (
    <div
      className={`st-heading ${[2, 3, 4, 5, 7].includes(number) ? 'st-heading-wide' : ''}`}
    >
      <div className="st-heading-title">
        <p className="typ-caption">
          {number} / {eyebrow}
        </p>
        <h2 className="typ-h2">{title}</h2>
      </div>
      {children && <div className="st-heading-copy">{children}</div>}
    </div>
  )
}
