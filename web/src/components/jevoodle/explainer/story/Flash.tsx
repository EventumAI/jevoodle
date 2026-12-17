'use client'
import { useEffect, useRef, useState } from 'react'
import { Figure, useReduced } from '../shared'
import { Action, answers, Doodle, Jev, Paper, percent } from './parts'
export function Flash() {
  const [index, setIndex] = useState(0)
  const [phase, setPhase] = useState<
    'rest' | 'blank' | 'flash' | 'question' | 'answer'
  >('rest')
  const [correct, setCorrect] = useState(false)
  const reduced = useReduced(),
    item = answers.flash[index]
  const first = useRef<HTMLButtonElement>(null),
    next = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (phase === 'question') first.current?.focus({ preventScroll: true })
    if (phase === 'answer') next.current?.focus({ preventScroll: true })
    if (phase !== 'blank' && phase !== 'flash') return
    let frame = 0,
      start: number | undefined
    // A fresh painted frame starts each phase, so a delayed frame cannot skip the doodle.
    const tick = (now: number) => {
      start ??= now
      if (now - start >= (phase === 'blank' ? 400 : 110))
        setPhase(phase === 'blank' ? 'flash' : 'question')
      else frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [phase])
  const shown =
    phase === 'flash' || phase === 'answer' || (reduced && phase === 'question')
  const result = correct
    ? `Yes, ${item.article} ${item.word}. You didn’t work that out. You just knew.`
    : `It was ${item.article} ${item.word}. It goes by fast!`
  return (
    <Figure
      id="flash"
      alt={`A short flash of ${item.article} ${item.word} doodle, with choices ${item.choices.join(', ')}. Jev’s recorded answer is ${item.word}, ${percent(item.p)}.`}
    >
      <Paper className="st-flash-paper">
        {shown ? (
          <Doodle strokes={item.strokes} label={`${item.word} doodle`} />
        ) : phase === 'rest' ? (
          <div className="st-flash-ready">
            <svg aria-hidden="true" viewBox="0 0 180 180">
              <path
                d="M60 57 C60 13 131 20 124 65 C121 86 89 85 89 117"
                fill="none"
                stroke="currentColor"
                strokeWidth="3"
                vectorEffect="non-scaling-stroke"
              />
              <circle cx="89" cy="140" r="3" fill="currentColor" />
            </svg>
            <Action onClick={() => setPhase(reduced ? 'question' : 'blank')}>
              {reduced ? 'Show a doodle' : 'Flash a doodle'}
            </Action>
          </div>
        ) : null}
      </Paper>
      <div className="st-flash-controls" data-flash-phase={phase}>
        <div
          role="status"
          className={
            phase === 'rest' || phase === 'blank' || phase === 'flash'
              ? 'typ-small'
              : 'typ-h6'
          }
        >
          {phase === 'question'
            ? 'What was it?'
            : phase === 'answer'
              ? result
              : 'Ready? Keep your eyes on the middle.'}
        </div>
        {phase === 'question' && (
          <div className="st-actions">
            {item.choices.map((choice, i) => (
              <button
                className="st-action typ-small"
                ref={i === 0 ? first : undefined}
                key={choice}
                onClick={() => {
                  setCorrect(choice === item.word)
                  setPhase('answer')
                }}
              >
                {choice[0].toUpperCase() + choice.slice(1)}
              </button>
            ))}
          </div>
        )}
        {phase === 'answer' && (
          <>
            <p className="typ-small st-with-jev">
              <Jev />
              Jev got it too: {item.word}, {percent(item.p)}.
            </p>
            <button
              ref={next}
              className="st-action typ-small"
              onClick={() => {
                setIndex((index + 1) % answers.flash.length)
                setPhase(reduced ? 'question' : 'blank')
              }}
            >
              Flash another
            </button>
          </>
        )}
      </div>
    </Figure>
  )
}
