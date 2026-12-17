'use client'
import { memo } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import { MOTION } from '@/components/jevoodle/local/motion'
import type { Odds as OddsData, Word } from './api'
function ordinal(n: number) {
  return `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] || 'th'}`
}
export const Odds = memo(function Odds({
  data,
  target,
  labels,
  title = 'Jev’s guesses',
  judged = true,
}: {
  data?: OddsData
  target: string
  labels?: Word[]
  title?: string
  judged?: boolean
}) {
  const reduced = useReducedMotion()
  const ranked = data?.ranked
    .filter((word) => !labels || labels.some((label) => label.id === word.id))
    .map((word) => ({
      ...word,
      label: labels?.find((label) => label.id === word.id)?.label || word.label,
    }))
  return (
    <section className="jev-odds" aria-label={title} data-testid="odds">
      <div className="flex items-center justify-between gap-2">
        <h3 className="typ-small">{title}</h3>
        {judged && (
          <span className="typ-caption text-text-grey">Judging this round</span>
        )}
      </div>
      <ol className="jev-odds-list">
        {(
          ranked ||
          Array.from({ length: 5 }, (_, i) => ({
            id: `empty-${i}`,
            label: i ? 'Waiting for a clue' : 'Make your first mark',
            p: 0,
          }))
        )
          .slice(0, 5)
          .map((word) => (
            <motion.li
              layout={!reduced ? 'position' : false}
              layoutDependency={data?.ranked.map((item) => item.id).join(',')}
              transition={{ duration: MOTION.durations.fast / 1000 }}
              key={word.id}
              className={word.id === target ? 'jev-target' : ''}
            >
              <div className="flex justify-between gap-2">
                <span className="typ-small">
                  {word.label}
                  {word.id === target && (
                    <span className="typ-caption"> / your word</span>
                  )}
                </span>
                <span className="typ-mono">{Math.round(word.p * 100)}%</span>
              </div>
              <div className="jev-bar-track">
                <motion.div
                  className="jev-bar"
                  initial={false}
                  animate={{
                    width: `${Math.max(0, Math.min(100, word.p * 100))}%`,
                  }}
                  transition={{
                    duration: reduced ? 0 : MOTION.durations.fast / 1000,
                    ease: MOTION.ease.outArr,
                  }}
                />
              </div>
            </motion.li>
          ))}
      </ol>
      {data && target && data.target.rank > 5 && (
        <p className="typ-tiny">your word: {ordinal(data.target.rank)}</p>
      )}
    </section>
  )
})
