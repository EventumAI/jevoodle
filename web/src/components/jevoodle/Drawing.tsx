'use client'
import { useRef, type PointerEvent } from 'react'
import type { Stroke } from './api'
import { path, pointCount, packet } from './strokes'
import { Button } from '@/components/jevoodle/local/Button'

export function Sketch({
  strokes,
  label = 'Drawing',
  className = '',
  viewBox = '0 0 1000 1000',
}: {
  strokes: Stroke[]
  label?: string
  className?: string
  viewBox?: string
}) {
  return (
    <svg
      viewBox={viewBox}
      role="img"
      aria-label={label}
      className={`jev-sketch ${className}`}
    >
      {strokes.map((s, i) => (
        <path
          key={i}
          d={path(s)}
          fill="none"
          stroke="currentColor"
          strokeWidth="9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </svg>
  )
}
export function Drawing({
  strokes,
  onChange,
  startedAt,
  disabled = false,
  small = false,
  label = 'Drawing canvas',
  helpId,
  maxPoints = 4000,
  maxStrokes = 80,
}: {
  strokes: Stroke[]
  onChange: (strokes: Stroke[]) => void
  startedAt: number
  disabled?: boolean
  small?: boolean
  label?: string
  helpId?: string
  maxPoints?: number
  maxStrokes?: number
}) {
  const current = useRef(strokes),
    pointer = useRef<number | null>(null),
    pointerType = useRef('')
  current.current = strokes
  function point(event: PointerEvent<SVGSVGElement>) {
    const box = event.currentTarget.getBoundingClientRect()
    return {
      x: Math.round(
        Math.max(
          0,
          Math.min(1000, ((event.clientX - box.left) / box.width) * 1000),
        ),
      ),
      y: Math.round(
        Math.max(
          0,
          Math.min(1000, ((event.clientY - box.top) / box.height) * 1000),
        ),
      ),
      t: Math.max(0, Math.round(performance.now() - startedAt)),
    }
  }
  function change(next: Stroke[]) {
    current.current = next
    onChange(next)
  }
  function down(event: PointerEvent<SVGSVGElement>) {
    if (
      !disabled &&
      event.pointerType === 'pen' &&
      pointerType.current === 'touch' &&
      pointer.current !== null
    ) {
      const old = pointer.current
      pointer.current = null
      change(current.current.slice(0, -1))
      if (event.currentTarget.hasPointerCapture(old))
        event.currentTarget.releasePointerCapture(old)
    }
    if (
      disabled ||
      pointer.current !== null ||
      (event.pointerType === 'mouse' && event.button !== 0)
    )
      return
    event.preventDefault()
    if (
      current.current.length >= maxStrokes ||
      pointCount(current.current) >= maxPoints
    )
      return
    pointerType.current = event.pointerType
    pointer.current = event.pointerId
    event.currentTarget.setPointerCapture(event.pointerId)
    const p = point(event)
    change([...current.current, { x: [p.x], y: [p.y], t: [p.t] }])
  }
  function move(event: PointerEvent<SVGSVGElement>) {
    if (disabled || pointer.current !== event.pointerId) return
    const p = point(event),
      all = [...current.current],
      s = all.at(-1)
    if (!s || pointCount(all) >= maxPoints) return
    if (s.x.at(-1) === p.x && s.y.at(-1) === p.y) return
    all[all.length - 1] = {
      x: [...s.x, p.x],
      y: [...s.y, p.y],
      t: [...s.t, p.t],
    }
    change(all)
  }
  function up(event: PointerEvent<SVGSVGElement>) {
    if (pointer.current !== event.pointerId) return
    move(event)
    pointer.current = null
    change(packet(current.current))
  }
  return (
    <div className={small ? 'jev-drawing jev-drawing-small' : 'jev-drawing'}>
      <svg
        data-testid={label === 'Drawing canvas' ? 'drawing-canvas' : undefined}
        viewBox="0 0 1000 1000"
        role="img"
        aria-label={label}
        aria-describedby={helpId}
        className="jev-canvas"
        style={{ touchAction: 'none' }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={(event) => {
          if (pointer.current === event.pointerId) {
            pointer.current = null
            change(packet(current.current))
          }
        }}
        onLostPointerCapture={(event) => {
          if (pointer.current === event.pointerId) {
            pointer.current = null
            change(packet(current.current))
          }
        }}
      >
        {strokes.map((s, i) => (
          <path
            key={i}
            d={path(s)}
            fill="none"
            stroke="currentColor"
            strokeWidth="9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
      </svg>
      <div className="jev-canvas-tools">
        <span className="typ-caption">
          {strokes.length ? 'Keep it sketchy.' : 'Your masterpiece goes here'}
        </span>
        <div className="flex gap-2">
          <Button
            variant="secondary"
            iconPosition="none"
            disabled={disabled || !strokes.length}
            onClick={() => change(current.current.slice(0, -1))}
            aria-label={`Undo ${small ? label : 'stroke'}`}
          >
            Undo
          </Button>
          <Button
            variant="secondary"
            iconPosition="none"
            disabled={disabled || !strokes.length}
            onClick={() => change([])}
            aria-label={`Clear ${small ? label : 'drawing'}`}
          >
            Clear
          </Button>
        </div>
      </div>
      {pointCount(strokes) >= maxPoints || strokes.length >= maxStrokes ? (
        <p className="typ-tiny">
          This canvas is full. Undo or clear to keep drawing.
        </p>
      ) : null}
    </div>
  )
}
