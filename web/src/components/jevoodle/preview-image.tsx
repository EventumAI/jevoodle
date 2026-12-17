import { ImageResponse } from 'next/og'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type { MeasuredSketch } from './beat-data'
import { path as strokePath } from './strokes'
import { guessSpeech } from './sharing'
const ink = '#110828',
  coral = '#f35e5c',
  paper = '#f0f3f7'
export async function previewImage(daily?: { number: number; maxAge: number }) {
  const font = await readFile(
    path.join(
      process.cwd(),
      'src/app/(jevoodle)/preview/draw/s/[id]/opengraph-image/fonts/Geist-Regular.ttf',
    ),
  )
  const data = daily
    ? null
    : JSON.parse(
        await readFile(
          path.join(process.cwd(), 'public/jevoodle/beat/bicycle.json'),
          'utf8',
        ),
      )
  const sketch: MeasuredSketch | undefined = data?.drawings.find(
    (s: MeasuredSketch) => s.id === 'qd-4624139417550848',
  )
  const trail = sketch
    ? [
        ...new Set(
          sketch.timeline.map((t) => t.top3[0]?.label).filter(Boolean),
        ),
      ].slice(-3)
    : []
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        background: paper,
        color: ink,
        fontFamily: 'Geist',
        display: 'flex',
        flexDirection: 'column',
        padding: '38px 48px',
      }}
    >
      <div style={{ display: 'flex', fontSize: 66, color: coral }}>
        Jevoodle.
      </div>
      {daily ? (
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div
            style={{ display: 'flex', fontSize: 64, marginTop: 34 }}
          >{`Daily Jevoodle #${daily.number}`}</div>
          <div style={{ display: 'flex', gap: 22, marginTop: 38 }}>
            {Array.from({ length: 5 }, (_, i) => (
              <div
                key={i}
                style={{
                  width: 124,
                  height: 124,
                  border: `3px solid ${ink}`,
                  background: 'white',
                }}
              />
            ))}
          </div>
          <div style={{ display: 'flex', fontSize: 30, marginTop: 28 }}>
            Five words. One shared puzzle. No spoilers.
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 42, marginTop: 18 }}>
          <div
            style={{
              display: 'flex',
              width: 390,
              height: 338,
              background: 'white',
              border: `2px solid ${ink}`,
              padding: 20,
            }}
          >
            <svg width="346" height="294" viewBox="0 0 1000 1000">
              {sketch?.strokes.map((s, i) => (
                <path
                  key={i}
                  d={strokePath(s)}
                  fill="none"
                  stroke={ink}
                  strokeWidth="10"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ))}
            </svg>
          </div>
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              width: 635,
              gap: 16,
            }}
          >
            <div style={{ display: 'flex', fontSize: 43, lineHeight: 1.15 }}>
              Draw. Jev guesses while you draw.
            </div>
            {trail.map((word, i) => (
              <div
                key={word}
                style={{
                  display: 'flex',
                  alignSelf: 'flex-start',
                  padding: '10px 22px',
                  background: i === trail.length - 1 ? coral : 'white',
                  border: `2px solid ${ink}`,
                  borderRadius: 12,
                  fontSize: 28,
                }}
              >
                {guessSpeech(word, i === trail.length - 1)}
              </div>
            ))}
          </div>
        </div>
      )}
      <div
        style={{
          display: 'flex',
          position: 'absolute',
          left: 48,
          bottom: 66,
          fontSize: 32,
        }}
      >
        jevoodle.com
      </div>
      <div
        style={{
          display: 'flex',
          position: 'absolute',
          left: 48,
          bottom: 28,
          fontSize: 18,
        }}
      >
        {daily
          ? 'Built by Eventum, a TypeSafe implementation partner'
          : "Sketches from Google's Quick, Draw! dataset (CC BY 4.0). Built by Eventum, a TypeSafe implementation partner."}
      </div>
    </div>,
    {
      width: 1200,
      height: 630,
      fonts: [{ name: 'Geist', data: font, style: 'normal', weight: 400 }],
      headers: {
        'Cache-Control': daily
          ? `public, max-age=0, s-maxage=${daily.maxAge}`
          : 'public, max-age=0, s-maxage=86400',
      },
    },
  )
}
