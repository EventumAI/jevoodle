import { ImageResponse } from 'next/og'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { getChallenge } from '@/components/jevoodle/challenge-server'
import { cardAddress } from '@/components/jevoodle/sharing'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params,
    d = await getChallenge(id)
  if (!d)
    return new Response('This challenge is gone', {
      status: 404,
      headers: { 'Cache-Control': 'no-store' },
    })
  const font = await readFile(
    path.join(
      process.cwd(),
      'src/app/(jevoodle)/preview/draw/s/[id]/opengraph-image/fonts/Geist-Regular.ttf',
    ),
  )
  return new ImageResponse(
    <div
      style={{
        width: 1200,
        height: 630,
        display: 'flex',
        flexDirection: 'column',
        padding: 42,
        gap: 24,
        background: '#f0f3f7',
        color: '#110828',
        fontFamily: 'Geist',
      }}
    >
      <div style={{ fontSize: 36, color: '#f35e5c' }}>Jevoodle.</div>
      <div style={{ fontSize: 50 }}>
        {`${d.creator || 'A friend'} challenges you`}
      </div>
      <div style={{ fontSize: 90 }}>
        {`${d.score.toLocaleString('en-US')} points`}
      </div>
      <div style={{ fontSize: 34 }}>
        {`${d.solved} of ${d.rounds} guessed. Same words. Your turn.`}
      </div>
      <div style={{ fontSize: 24, marginTop: 'auto' }}>
        Built by Eventum, a TypeSafe implementation partner
      </div>
      <div style={{ fontSize: 24 }}>{cardAddress()}</div>
    </div>,
    {
      width: 1200,
      height: 630,
      fonts: [{ name: 'Geist', data: font, weight: 400, style: 'normal' }],
      headers: { 'Cache-Control': 'public, max-age=0, s-maxage=540' },
    },
  )
}
