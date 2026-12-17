'use client'
import { motion, useReducedMotion } from 'motion/react'
import { MOTION } from '@/components/jevoodle/local/motion'
export { guessSpeech } from './sharing'
// Original little pencil-spark character, drawn for Jevoodle.
export function JevMark() {
  return (
    <svg
      className="jev-mark"
      viewBox="0 0 64 64"
      aria-hidden="true"
      fill="none"
    >
      <path
        d="M13 19 30 8 49 19 53 43 34 55 13 45Z"
        fill="var(--bg-coral)"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <path
        d="m15 12-4-6M35 5l2-4M54 14l6-4M20 53l-3 7M47 51l5 7"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <path
        d="M24 27v6m16-6v6m-16 7q8 7 16-1"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  )
}
export function Speech({ text, won = false }: { text: string; won?: boolean }) {
  const reduced = useReducedMotion()
  return (
    <div className="jev-speaker">
      <JevMark />
      <motion.div
        className={`jev-speech ${won ? 'jev-win' : ''}`}
        aria-live="polite"
        aria-atomic="true"
        initial={{ opacity: 0, y: reduced ? 0 : 4 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: MOTION.durations.microSec }}
      >
        <p className="typ-caption">Jev says</p>
        <p className="typ-h6 text-balance">{text}</p>
      </motion.div>
    </div>
  )
}
export function WinBurst({ elapsed }: { elapsed: number }) {
  const reduced = useReducedMotion()
  return (
    <motion.div
      className="jev-celebration"
      data-testid="win-moment"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: MOTION.durations.microSec }}
    >
      {!reduced &&
        Array.from({ length: 12 }, (_, i) => (
          <motion.span
            key={i}
            className="jev-confetti"
            aria-hidden="true"
            initial={{ x: 0, y: 0, opacity: 1, rotate: 0 }}
            animate={{
              x: Math.cos((i * Math.PI) / 6) * 145,
              y: Math.sin((i * Math.PI) / 6) * 145,
              opacity: [1, 1, 0],
              rotate: i * 35,
            }}
            transition={{
              duration: (MOTION.durations.hero + MOTION.durations.fast) / 1000,
            }}
          >
            {['✧', '○', '〰'][i % 3]}
          </motion.span>
        ))}
      <div className="jev-win-time">
        <p className="typ-caption">Jev got it!</p>
        <p className="typ-super">
          {(elapsed / 1000).toFixed(1)}
          <span className="typ-h5"> s</span>
        </p>
      </div>
    </motion.div>
  )
}
