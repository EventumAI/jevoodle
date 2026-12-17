'use client'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Figure } from '../shared'
import { answers, Paper, percent, usePlayOnce } from './parts'
const doodles = answers.line.doodles
function stack(width: number, tile: number) {
  const ends: number[] = []
  const rows = doodles.map((d) => {
    const left = d.p * (width - tile)
    let row = ends.findIndex((end) => end + 6 <= left)
    if (row === -1) row = ends.length
    ends[row] = left + tile
    return row
  })
  return { rows, height: ends.length * (tile + 2) + 32 }
}
const layouts = [stack(300, 44), stack(320, 52), stack(640, 64), stack(900, 84)]
function list(words: string[]) {
  return words.length < 3
    ? words.join(' and ')
    : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`
}
export function lineSentence(value: number) {
  const accepted = doodles.filter((d) => d.p * 100 >= value),
    wrong = accepted.filter((d) => d.word !== 'cat').reverse()
  const missed = doodles.filter(
    (d) => d.word === 'cat' && d.p * 100 < value,
  ).length
  if (!accepted.length) return `At ${value}%, nothing counts as a cat.`
  let sentence = `At ${value}%, ${accepted.length} ${accepted.length === 1 ? 'doodle counts' : 'doodles count'} as ${accepted.length === 1 ? 'a cat' : 'cats'}`
  const animals = [...new Set(wrong.map((d) => d.word))].map((word) => {
    const count = wrong.filter((d) => d.word === word).length
    return count === 2
      ? `two ${word === 'mouse' ? 'mice' : `${word}s`}`
      : `${/^[aeiou]/.test(word) ? 'an' : 'a'} ${word}`
  })
  if (wrong.length)
    sentence += `. ${wrong.length} of them ${wrong.length === 1 ? 'isn’t' : 'aren’t'}: ${list(animals)}.`
  else
    sentence +=
      accepted.length === 1
        ? ', and it is a cat.'
        : accepted.length === 2
          ? ', and both are cats.'
          : ', and all of them are cats.'
  return `${sentence} ${missed ? `${missed} real ${missed === 1 ? 'cat is' : 'cats are'} left out.` : 'No real cat is left out.'}`
}
export function Line() {
  const ref = useRef<HTMLDivElement>(null),
    { elapsed } = usePlayOnce(ref, 1200)
  const plot = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(900)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setWidth(entry.contentRect.width),
    )
    if (plot.current) observer.observe(plot.current)
    return () => observer.disconnect()
  }, [])
  const size = width >= 900 ? 3 : width >= 640 ? 2 : width >= 320 ? 1 : 0
  const tile = [44, 52, 64, 84][size]
  const [chosen, setChosen] = useState<number | null>(null),
    [live, setLive] = useState(lineSentence(70))
  const value = chosen ?? Math.round(70 * Math.min(1, elapsed / 1200)),
    sentence = lineSentence(value)
  useEffect(() => {
    const timer = setTimeout(() => setLive(sentence), 300)
    return () => clearTimeout(timer)
  }, [sentence])
  return (
    <div ref={ref} className="st-line-wrap">
      <Figure
        id="line"
        alt={`Sixteen doodles, eight real cats, arranged by Jev’s answer to “${answers.line.question}” ${doodles.map((d) => `${d.word} ${percent(d.p)}`).join(', ')}. ${sentence}`}
      >
        <div className="st-line-legend typ-small">
          <span>
            <i className="st-cross" aria-hidden="true" />A cat left out, or
            another animal let in
          </span>
          <span>Height means nothing. We stacked them to fit.</span>
        </div>
        <div
          className="st-line-toy"
          style={
            {
              '--cut': `calc(${value / 100} * (100% - var(--tile)) + var(--tile) / 2)`,
            } as CSSProperties
          }
        >
          <div className="st-line-white" aria-hidden="true" />
          <div
            ref={plot}
            className="st-line-plot"
            style={
              {
                '--height-small': `${layouts[0].height}px`,
                '--height-phone': `${layouts[1].height}px`,
                '--height-medium': `${layouts[2].height}px`,
                '--height-large': `${layouts[3].height}px`,
              } as CSSProperties
            }
          >
            {doodles.map((d, i) => {
              const inside = d.p * 100 >= value,
                wrong = inside !== (d.word === 'cat')
              return (
                <div
                  key={i}
                  aria-hidden="true"
                  className={`st-tile ${inside ? 'st-in' : 'st-out'} ${wrong ? 'st-wrong' : ''}`}
                  style={
                    {
                      left: `calc(${d.p} * (100% - var(--tile)))`,
                      '--row-small': layouts[0].rows[i],
                      '--row-phone': layouts[1].rows[i],
                      '--row-medium': layouts[2].rows[i],
                      '--row-large': layouts[3].rows[i],
                    } as CSSProperties
                  }
                >
                  <Paper strokes={d.strokes} />
                  {wrong && <span className="st-cross" />}
                </div>
              )
            })}
            <div
              className="st-cut"
              aria-hidden="true"
              style={{
                left: `calc(${value / 100} * (100% - var(--tile)) + var(--tile) / 2)`,
              }}
            >
              <span className="typ-h5 st-cut-number">{value}%</span>
              {(value / 100) * (width - tile) > 100 && (
                <span className="typ-small st-cut-left">← Not a cat</span>
              )}
              {(1 - value / 100) * (width - tile) > 70 && (
                <span className="typ-small st-cut-right">Cat →</span>
              )}
            </div>
          </div>
          <div className="st-line-slider">
            <span
              className="st-thumb-label typ-h5"
              aria-hidden="true"
              style={{ left: `calc(${value / 100} * (100% - var(--tile)))` }}
            >
              ‹ ›
            </span>
            <input
              type="range"
              min="0"
              max="100"
              step="1"
              value={value}
              aria-label="How sure is sure enough?"
              aria-valuetext={`${value}%`}
              onChange={(e) => setChosen(Number(e.target.value))}
            />
            {chosen === null && (
              <span
                className="st-drag typ-small"
                aria-hidden="true"
                style={{
                  left: `calc(${value / 100} * (100% - var(--tile)) + var(--tile) + 10px)`,
                }}
              >
                Drag me
              </span>
            )}
          </div>
        </div>
        <div className="st-line-axis typ-small">
          <span>0%</span>
          <span>How sure Jev was that it’s a cat</span>
          <span>100%</span>
        </div>
        <p className="typ-h5 st-line-sentence" aria-hidden="true">
          {sentence}
        </p>
        <p className="st-sr" role="status" aria-live="polite">
          {live}
        </p>
      </Figure>
    </div>
  )
}
