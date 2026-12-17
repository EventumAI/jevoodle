import { ImageResponse } from 'next/og'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import recording from '@/components/jevoodle/explainer/data/replay.json'
import { path as strokePath } from '@/components/jevoodle/strokes'
export const runtime = 'nodejs'
export const dynamic = 'force-static'
export async function GET() {
  const font = await readFile(
    path.join(
      process.cwd(),
      'src/app/(jevoodle)/preview/draw/s/[id]/opengraph-image/fonts/Geist-Regular.ttf',
    ),
  )
  return new ImageResponse(
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        height: '100%',
        padding: '38px 48px',
        color: '#110828',
        background: '#f0f3f7',
        fontFamily: 'Geist',
      }}
    >
      <div style={{ display: 'flex', fontSize: 52, color: '#a62e31' }}>
        Jevoodle.
      </div>
      <div style={{ display: 'flex', gap: 48, marginTop: 28 }}>
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            width: 650,
            gap: 24,
          }}
        >
          <div style={{ display: 'flex', fontSize: 68, lineHeight: 1.06 }}>
            A few lines. A whole lot of guesses.
          </div>
          <div style={{ display: 'flex', fontSize: 30 }}>
            Meet Jev, TypeSafe&apos;s System One model.
          </div>
          <div
            style={{
              display: 'flex',
              alignSelf: 'flex-start',
              background: '#f35e5c',
              padding: '14px 24px',
              fontSize: 26,
            }}
          >
            Watch Jev guess →
          </div>
        </div>
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            width: 380,
            gap: 12,
          }}
        >
          <div
            style={{
              display: 'flex',
              background: '#fff',
              border: '2px solid #110828',
              padding: 15,
            }}
          >
            <svg width="330" height="260" viewBox="0 0 1000 1000">
              {recording.strokes.map((s, i) => (
                <path
                  key={i}
                  d={strokePath(s)}
                  fill="none"
                  stroke="#110828"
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
              border: '2px solid #110828',
              padding: '12px 20px',
              borderRadius: 12,
              fontSize: 26,
            }}
          >
            Is it a bicycle?
          </div>
        </div>
      </div>
      <div
        style={{
          display: 'flex',
          position: 'absolute',
          left: 48,
          bottom: 64,
          fontSize: 22,
        }}
      >
        Built by Eventum, a TypeSafe implementation partner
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
        Sketches from Google&apos;s Quick, Draw! dataset (CC BY 4.0)
      </div>
    </div>,
    {
      width: 1200,
      height: 630,
      fonts: [{ name: 'Geist', data: font, style: 'normal', weight: 400 }],
    },
  )
}
