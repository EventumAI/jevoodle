'use client'
import { useState } from 'react'
import { Button } from '@/components/jevoodle/local/Button'
import { api, ApiError, clientId, type Stroke, type Taught } from './api'
import { Drawing } from './Drawing'
import { pointCount, packet } from './strokes'
export function Teach({
  onTaught,
  onError,
}: {
  onTaught: (taught: Taught) => void
  onError: (error: unknown) => void
}) {
  const [name, setName] = useState(''),
    [examples, setExamples] = useState<[Stroke[], Stroke[], Stroke[]]>([
      [],
      [],
      [],
    ]),
    [message, setMessage] = useState(''),
    [naughty, setNaughty] = useState(false),
    [submitting, setSubmitting] = useState(false),
    [start] = useState(() => performance.now())
  async function submit() {
    if (submitting) return
    if (!/^[A-Za-z0-9 -]{1,20}$/.test(name) || !name.trim()) {
      setMessage('Give it a name: 1 to 20 letters, digits, spaces or hyphens.')
      return
    }
    if (examples.some((s) => pointCount(s) < 2)) {
      setMessage('Three drawings, please. Even a doodle needs a few lines.')
      return
    }
    const serialized = examples.map(packet) as typeof examples
    if (
      serialized.reduce((n, drawing) => n + pointCount(drawing), 0) > 4000 ||
      serialized.reduce((n, drawing) => n + drawing.length, 0) > 80
    ) {
      setMessage(
        'Your examples are full. Undo a few lines or clear an example, then try again.',
      )
      return
    }
    setSubmitting(true)
    setMessage('')
    try {
      const taught = await api.teach({
        client_id: clientId(),
        name: name.trim(),
        examples: serialized,
      })
      onTaught({ ...taught, examples: serialized })
    } catch (error) {
      if (error instanceof ApiError && error.body.error === 'rejected') {
        const reason = error.body.reason
        setMessage(
          reason === 'naughty'
            ? 'STOP BEING SO NAUGHTY! Your pencil knows what it did.'
            : reason === 'writing'
              ? 'Nice try! No writing. Draw it.'
              : reason === 'blank'
                ? 'Invisible ink? Draw all three examples.'
                : reason === 'unsure'
                  ? error.message
                  : 'That name won’t fit. Try 1 to 20 letters, digits, spaces or hyphens.',
        )
        if (reason === 'naughty') {
          setNaughty(true)
          setExamples([[], [], []])
        }
      } else if (
        error instanceof ApiError &&
        (error.body.error === 'resting' ||
          error.body.error === 'teach_not_found')
      )
        onError(error)
      else
        setMessage(
          'Jev couldn’t check these examples. They are still here. Try again.',
        )
    } finally {
      setSubmitting(false)
    }
  }
  return (
    <section className="flex flex-col gap-6" aria-label="Teach Jev">
      <div className="flex flex-col gap-3">
        <p className="typ-caption">A word of your own</p>
        <h2 className="typ-h2 text-balance">Teach Jev a word.</h2>
        <p className="typ-medium text-pretty">
          Invent a thing. Name it. Draw it three times. Then see if Jev
          recognizes a fourth.
        </p>
      </div>
      <label className="flex flex-col gap-3">
        <span className="typ-small">What’s it called?</span>
        <input
          className="jev-input typ-h5"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={20}
          placeholder="e.g. floofaloop"
          aria-describedby="name-help"
        />
      </label>
      <p id="name-help" className="typ-tiny text-text-grey">
        1 to 20 characters: letters, digits, spaces or hyphens.
      </p>
      {naughty ? (
        <div className="jev-notice flex flex-col gap-4">
          <p role="alert" className="typ-h4 text-balance">
            {message}
          </p>
          <Button
            onClick={() => {
              setNaughty(false)
              setMessage('')
            }}
          >
            Try fresh examples
          </Button>
        </div>
      ) : (
        <>
          <p id="teach-drawing-help" className="typ-tiny">
            Draw with your finger, pen or mouse. The three canvases share a
            drawing allowance; undo or clear if they fill up.
          </p>
          <div className="jev-teach-grid">
            {examples.map((strokes, i) => (
              <div key={i} className="flex flex-col gap-3">
                <h3 className="typ-caption">Example {i + 1}</h3>
                <Drawing
                  small
                  helpId="teach-drawing-help"
                  maxPoints={Math.max(
                    0,
                    4000 -
                      examples.reduce(
                        (n, drawing, j) =>
                          n + (j === i ? 0 : pointCount(drawing)),
                        0,
                      ),
                  )}
                  maxStrokes={Math.max(
                    0,
                    80 -
                      examples.reduce(
                        (n, drawing, j) => n + (j === i ? 0 : drawing.length),
                        0,
                      ),
                  )}
                  label={`Example ${i + 1} canvas`}
                  strokes={strokes}
                  startedAt={start}
                  disabled={submitting}
                  onChange={(next) =>
                    setExamples(
                      (old) =>
                        old.map((s, n) =>
                          n === i ? next : s,
                        ) as typeof examples,
                    )
                  }
                />
              </div>
            ))}
          </div>
          <p className="typ-small text-pretty" role="alert">
            {message}
          </p>
          <Button className="self-start" onClick={submit}>
            {submitting
              ? 'Jev is checking your examples…'
              : 'Teach Jev, then test it'}
          </Button>
        </>
      )}
    </section>
  )
}
