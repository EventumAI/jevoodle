'use client'

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import Link from 'next/link'
import { animate, motion, useInView } from 'motion/react'
import { MOTION } from '@/components/jevoodle/local/motion'
import { Button } from '@/components/jevoodle/local/Button'
import { jevoodleHost } from '../host'

const reducedQuery = '(prefers-reduced-motion: reduce)'
function subscribeReduced(notify: () => void) {
  const query = window.matchMedia(reducedQuery)
  query.addEventListener('change', notify)
  return () => query.removeEventListener('change', notify)
}
export function useReduced() {
  return useSyncExternalStore(
    subscribeReduced,
    () => window.matchMedia(reducedQuery).matches,
    () => true,
  )
}
export const CREDIT = 'Built by Eventum, a TypeSafe implementation partner'
export const DATASET = "Sketches from Google's Quick, Draw! dataset (CC BY 4.0)"
export const MEASUREMENT = 'Eventum tests, December 10, 2026 · jev-1.14.0'
export const PILOT = 'Pilot, 200 sketches, December 9, 2026 · jev-1.14.0'
export const sources = {
  model: 'https://docs.typesafe.ai/concepts/system-one',
  pricing: 'https://typesafe.ai/pricing',
  images: 'https://docs.typesafe.ai/images',
  judgments: 'https://typesafe.ai/blog/dont-call-it-a-decision-model',
}
export function useGamePath() {
  const [base, setBase] = useState('/preview/draw')
  // Before the first paint, so jevoodle.com never preloads the preview address.
  useLayoutEffect(() => {
    setBase(jevoodleHost(window.location.host) ? '' : '/preview/draw')
  }, [])
  return base
}
export function Play({ children = 'Play Jevoodle' }: { children?: ReactNode }) {
  const base = useGamePath()
  return (
    <Button href={base || '/'} className="ex-play" data-play-link>
      {children}
    </Button>
  )
}
export function Credit() {
  return (
    <Link
      className="typ-tiny ex-credit"
      href="https://www.eventum.ai/jev-builds"
    >
      {CREDIT}
    </Link>
  )
}
export function Dataset() {
  return (
    <Link
      className="typ-tiny ex-source"
      href="https://github.com/googlecreativelab/quickdraw-dataset"
    >
      {DATASET}
    </Link>
  )
}
export function Source({
  children,
  href,
}: {
  children: ReactNode
  href?: string
}) {
  return (
    <p className="typ-tiny ex-source">
      {href ? <Link href={href}>{children} ↗</Link> : children}
    </p>
  )
}
export function Figure({
  id,
  alt,
  children,
  className = '',
}: {
  id: string
  alt: string
  children: ReactNode
  className?: string
}) {
  return (
    <figure
      data-figure={id}
      aria-labelledby={`${id}-alt`}
      className={`ex-figure ${className}`}
    >
      {children}
      <figcaption id={`${id}-alt`} className="typ-tiny ex-alt" data-figure-alt>
        {alt}
      </figcaption>
    </figure>
  )
}
export function Reveal({
  children,
  className = '',
}: {
  children: ReactNode
  className?: string
}) {
  const reduced = useReduced()
  return (
    <motion.div
      className={className}
      initial={false}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true }}
    >
      <motion.div
        key={reduced ? 'static' : 'animated'}
        initial={reduced ? false : { opacity: 0.6, y: MOTION.offset.soft }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: '0px 0px 15% 0px' }}
        transition={{
          duration: reduced ? 0 : MOTION.durations.base / 1000,
          ease: MOTION.ease.outArr,
        }}
      >
        {children}
      </motion.div>
    </motion.div>
  )
}
export function Count({
  value,
  prefix = '',
  suffix = '',
  decimals = 0,
}: {
  value: number
  prefix?: string
  suffix?: string
  decimals?: number
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const inView = useInView(ref, { once: true })
  const reduced = useReduced()
  const [count, setCount] = useState(value)
  useEffect(() => {
    if (!inView || reduced) {
      setCount(value)
      return
    }
    const controls = animate(0, value, {
      duration: MOTION.durations.statCountSec,
      ease: MOTION.ease.outArr,
      onUpdate: setCount,
    })
    return () => controls.stop()
  }, [inView, reduced, value])
  const format = (v: number) =>
    v.toLocaleString('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })
  return (
    <span ref={ref} aria-label={`${prefix}${format(value)}${suffix}`}>
      <span aria-hidden="true">
        {prefix}
        {format(reduced ? value : count)}
        {suffix}
      </span>
    </span>
  )
}
export function Bar({
  fraction,
  delay = 0,
}: {
  fraction: number
  delay?: number
}) {
  const reduced = useReduced()
  return (
    <span className="ex-bar-track">
      <motion.span
        key={reduced ? 'static' : 'animated'}
        className="ex-bar-fill"
        style={{ width: `${fraction * 100}%`, transformOrigin: 'left' }}
        initial={reduced ? false : { scaleX: 0 }}
        whileInView={{ scaleX: 1 }}
        viewport={{ once: true }}
        transition={{
          duration: reduced ? 0 : MOTION.durations.base / 1000,
          delay: reduced ? 0 : delay,
          ease: MOTION.ease.outArr,
        }}
      />
    </span>
  )
}
export function DrawnLine({
  kind = 'underline',
}: {
  kind?: 'underline' | 'arrow' | 'frame'
}) {
  const reduced = useReduced()
  const d =
    kind === 'arrow'
      ? 'M6 12 Q120 7 210 27 M188 9 L212 27 L184 40'
      : kind === 'frame'
        ? 'M2 2 L222 1 L221 49 L1 48 Z'
        : 'M3 25 Q90 9 216 18 M8 31 Q110 20 210 25'
  // Reveal a hand-drawn SVG using a transform, without animating layout or stroke properties.
  return (
    <motion.svg
      key={reduced ? 'static' : 'animated'}
      aria-hidden="true"
      preserveAspectRatio={kind === 'frame' ? 'none' : 'xMidYMid meet'}
      viewBox="0 0 224 50"
      className={`ex-scribble ex-scribble-${kind}`}
      style={{ transformOrigin: 'left' }}
      initial={reduced ? false : { scaleX: 0, opacity: 0 }}
      whileInView={{ scaleX: 1, opacity: 1 }}
      viewport={{ once: true }}
      transition={{
        duration: reduced ? 0 : MOTION.durations.base / 1000,
        ease: MOTION.ease.outArr,
      }}
    >
      <path
        d={d}
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </motion.svg>
  )
}
