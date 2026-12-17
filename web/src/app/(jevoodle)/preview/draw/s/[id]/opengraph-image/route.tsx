import { ImageResponse } from 'next/og'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type { CSSProperties, ReactNode } from 'react'
import { getShare } from '@/components/jevoodle/share-server'
import {
  cardAddress,
  shareRound,
  shareTitle,
  seconds,
  type PublicRound,
} from '@/components/jevoodle/sharing'
import { dollars } from '@/components/jevoodle/recovery'
import { path as strokePath } from '@/components/jevoodle/strokes'
import type { Stroke } from '@/components/jevoodle/api'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const ink = '#110828',
  coral = '#f35e5c',
  paper = '#f0f3f7',
  grey = '#696475'
function Box({
  x,
  y,
  w,
  h,
  style,
  children,
}: {
  x: number
  y: number
  w?: number
  h?: number
  style?: CSSProperties
  children?: ReactNode
}) {
  return (
    <div
      style={{
        display: 'flex',
        position: 'absolute',
        left: x,
        top: y,
        ...(w !== undefined ? { width: w } : {}),
        ...(h !== undefined ? { height: h } : {}),
        ...style,
      }}
    >
      {children}
    </div>
  )
}
function Text({
  x,
  y,
  size = 24,
  color = ink,
  w = 1100,
  children,
}: {
  x: number
  y: number
  size?: number
  color?: string
  w?: number
  children: ReactNode
}) {
  return (
    <Box x={x} y={y} w={w} style={{ fontSize: size, color, lineHeight: 1.2 }}>
      {children}
    </Box>
  )
}
function Drawing({ strokes, size }: { strokes: Stroke[]; size: number }) {
  return (
    <svg width={size} height={size} viewBox="-12 -12 1024 1024">
      {strokes.map((s, i) => (
        <path
          key={i}
          d={strokePath(s)}
          fill="none"
          stroke={ink}
          strokeWidth={10}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </svg>
  )
}
function Notebook({
  x,
  y,
  w,
  h,
  strokes,
  size,
}: {
  x: number
  y: number
  w: number
  h: number
  strokes: Stroke[]
  size: number
}) {
  return (
    <Box
      x={x}
      y={y}
      w={w}
      h={h}
      style={{
        border: `2px solid ${ink}`,
        background: '#fff',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Box x={36} y={0} w={1} h={h - 4} style={{ background: coral }} />
      {Array.from({ length: Math.floor(h / 49) }, (_, i) => (
        <Box
          key={i}
          x={13}
          y={24 + i * 49}
          w={9}
          h={9}
          style={{ borderRadius: 5, background: paper }}
        />
      ))}
      <Drawing strokes={strokes} size={size} />
    </Box>
  )
}
function Trail({ round }: { round: PublicRound }) {
  const all = round.trail || [],
    trail = all.length > 3 ? [all[0], '… ' + all.at(-2), all.at(-1)] : all
  return (
    <Box
      x={580}
      y={148}
      w={560}
      style={{ flexDirection: 'column', gap: 10, alignItems: 'flex-start' }}
    >
      {trail.map((guess, i) => (
        <div
          key={i}
          style={{
            display: 'flex',
            border: `1px solid ${ink}`,
            borderRadius: 8,
            padding: '7px 14px',
            fontSize: 26,
            lineHeight: 1.2,
            background:
              round.outcome === 'won' &&
              i === trail.length - 1 &&
              guess === round.word
                ? coral
                : '#fff',
          }}
        >
          {guess}
          {round.outcome === 'won' &&
          i === trail.length - 1 &&
          guess === round.word
            ? '!'
            : '?'}
        </div>
      ))}
    </Box>
  )
}
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params,
    data = await getShare(id)
  if (!data)
    return new Response('This doodle is gone', {
      status: 404,
      headers: { 'Cache-Control': 'no-store' },
    })
  const dir = path.join(
    process.cwd(),
    'src/app/(jevoodle)/preview/draw/s/[id]/opengraph-image/fonts',
  )
  const [geist, mono] = await Promise.all([
    readFile(path.join(dir, 'Geist-Regular.ttf')),
    readFile(path.join(dir, 'JetBrainsMono-Regular.ttf')),
  ])
  const round = shareRound(data),
    lesson = data.kind === 'teach' || data.kind === 'challenge',
    game = data.kind === 'game',
    rounds = Array.isArray(data.rounds) ? data.rounds : []
  const cost = game
    ? (data.cost_usd ??
      (rounds.every((r) => r.cost_usd !== undefined)
        ? rounds.reduce((n, r) => n + r.cost_usd!, 0)
        : undefined))
    : round.cost_usd
  const wins = rounds.filter((r) => r.outcome === 'won')
  if (
    data.kind === 'daily' ||
    data.kind === 'duel' ||
    (data.kind === 'beat' && data.verified)
  ) {
    const colors: Record<string, string> = {
      '🟩': '#22a06b',
      '🟨': '#d9b834',
      '🟧': '#d8793b',
      '🟥': '#c74744',
    }
    return new ImageResponse(
      <div
        style={{
          display: 'flex',
          width: 1200,
          height: 630,
          background: paper,
          color: ink,
          fontFamily: 'Geist',
          position: 'relative',
        }}
      >
        <Text x={42} y={40} size={46}>
          {shareTitle(data)}
        </Text>
        <Text x={42} y={115} size={30} color={coral}>
          Jevoodle.
        </Text>
        {data.kind === 'beat' && data.verified ? (
          <>
            <Box x={42} y={165}>
              <Drawing strokes={data.strokes || []} size={350} />
            </Box>
            {data.results?.map((r, i) => (
              <Box
                key={i}
                x={425}
                y={170 + i * 54}
                style={{ fontSize: 22, width: 740, gap: 18 }}
              >
                <div style={{ display: 'flex', width: 245 }}>{r.label}</div>
                <div style={{ display: 'flex', width: 285 }}>
                  You:{' '}
                  {r.player_ms === null
                    ? 'no correct guess'
                    : `${seconds(r.player_ms)} s`}
                </div>
                <div style={{ display: 'flex' }}>
                  Jev: {seconds(r.jev_ms)} s
                </div>
              </Box>
            ))}
          </>
        ) : data.kind === 'daily' ? (
          <>
            <Box x={42} y={180} style={{ gap: 25 }}>
              {Array.from(data.grid || '').map((v, i) => (
                <div
                  key={i}
                  style={{
                    width: 125,
                    height: 125,
                    background: colors[v] || grey,
                  }}
                />
              ))}
            </Box>
            <Text x={42} y={360} size={66}>
              {(data.score || 0).toLocaleString('en-US')} points
            </Text>
            <Text x={42} y={460} size={28}>
              {[
                data.rank ? `Rank #${data.rank}` : 'Unranked',
                data.streak ? `${data.streak} day streak` : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          </>
        ) : (
          <>
            <Text x={42} y={210} size={64}>
              You: {(data.score || 0).toLocaleString('en-US')}
            </Text>
            <Text x={42} y={320} size={48}>
              {data.creator || 'Your friend'}:{' '}
              {(data.creator_score || 0).toLocaleString('en-US')}
            </Text>
            <Text x={42} y={460} size={30}>
              Same six words. Your turn?
            </Text>
          </>
        )}
        {data.kind === 'beat' && (
          <Text x={42} y={520} size={16}>
            Sketches from Google&apos;s Quick, Draw! dataset (CC BY 4.0)
          </Text>
        )}
        <Text x={42} y={556} size={23}>
          Built by Eventum, a TypeSafe implementation partner
        </Text>
        <Text x={42} y={594} size={23}>
          {cardAddress()}
        </Text>
      </div>,
      {
        width: 1200,
        height: 630,
        fonts: [{ name: 'Geist', data: geist, weight: 400, style: 'normal' }],
        headers: { 'Cache-Control': 'public, max-age=0, s-maxage=540' },
      },
    )
  }
  return new ImageResponse(
    <div
      style={{
        display: 'flex',
        position: 'relative',
        width: '100%',
        height: '100%',
        background: paper,
        color: ink,
        fontFamily: 'Geist',
      }}
    >
      <Box x={0} y={0} w={12} h={630} style={{ background: coral }} />
      {game ? (
        <>
          <Text x={40} y={24} size={42} w={900}>
            {shareTitle(data)}
          </Text>
          <Text x={970} y={30} size={30} color={coral} w={200}>
            Jevoodle.
          </Text>
          <Text x={42} y={80} size={24}>
            {wins.length
              ? `${seconds(wins.reduce((n, r) => n + r.elapsed_ms, 0) / wins.length)} s average to guess`
              : `${rounds.length} little mysteries.`}
          </Text>
          {cost !== undefined && (
            <Text x={700} y={80} size={23} w={460}>
              Jev cost for this game: {dollars(cost)}
            </Text>
          )}
          {rounds.slice(0, 6).map((r, i) => {
            const x = 40 + (i % 3) * 380,
              y = 122 + Math.floor(i / 3) * 202
            return (
              <Box
                key={i}
                x={x}
                y={y}
                w={360}
                h={186}
                style={{ background: '#fff', border: `1px solid ${ink}` }}
              >
                {r.outcome === 'voided' ? (
                  <Text x={24} y={58} size={24} w={308}>
                    This round stays out of the sketchbook.
                  </Text>
                ) : (
                  <>
                    <Box x={16} y={12}>
                      <Drawing strokes={r.strokes || []} size={152} />
                    </Box>
                    <Text x={185} y={38} size={23} w={160}>
                      {r.word}
                    </Text>
                    <Text x={185} y={86} size={30} w={170}>
                      {seconds(r.elapsed_ms)} s
                    </Text>
                    <Text
                      x={185}
                      y={132}
                      size={18}
                      w={170}
                      color={r.outcome === 'won' ? coral : grey}
                    >
                      {r.outcome === 'won'
                        ? '✓ GOT IT'
                        : r.outcome === 'skipped'
                          ? '× SKIPPED'
                          : '× STUMPED'}
                    </Text>
                  </>
                )}
              </Box>
            )
          })}
        </>
      ) : lesson ? (
        <>
          <Text
            x={40}
            y={24}
            size={shareTitle(data).length > 55 ? 28 : 34}
            w={1120}
          >
            {shareTitle(data)}
          </Text>
          <Text x={42} y={80} size={20} color={grey} w={500}>
            {data.kind === 'teach'
              ? 'My 3 examples'
              : 'How your friend drew it'}
          </Text>
          {data.examples?.slice(0, 3).map((strokes, i) => (
            <Box
              key={i}
              x={42 + i * 170}
              y={112}
              w={150}
              h={130}
              style={{
                background: '#fff',
                border: `1px solid ${ink}`,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Drawing strokes={strokes} size={120} />
            </Box>
          ))}
          <Notebook
            x={42}
            y={260}
            w={488}
            h={270}
            strokes={round.strokes || []}
            size={250}
          />
          <Text x={580} y={80} size={48} w={560}>
            Jevoodle.
          </Text>
          <Trail round={round} />
          <Text x={580} y={342} size={80} w={560}>
            {seconds(round.elapsed_ms)} s
          </Text>
          <Text x={584} y={443} size={23} w={550}>
            Taught with 3 drawings. No training.
          </Text>
          {cost !== undefined && (
            <Text x={584} y={490} size={24} w={550}>
              Jev cost: {dollars(cost)}
            </Text>
          )}
        </>
      ) : (
        <>
          <Notebook
            x={42}
            y={36}
            w={488}
            h={480}
            strokes={round.strokes || []}
            size={420}
          />
          <Text x={100} y={477} size={26} w={410}>
            {round.word}
          </Text>
          <Text x={580} y={34} size={60} w={560}>
            Jevoodle.
          </Text>
          <Box
            x={584}
            y={115}
            style={{ fontFamily: 'Mono', fontSize: 17, color: grey }}
          >
            JEV’S GUESSING TRAIL
          </Box>
          <Trail round={round} />
          {data.beat ? (
            <>
              <Text x={580} y={346} size={42} w={560}>
                You:{' '}
                {data.beat.player_ms === null
                  ? 'no correct guess'
                  : `${seconds(data.beat.player_ms)} s`}
              </Text>
              <Text x={584} y={416} size={30} w={550}>
                Jev:{' '}
                {data.beat.jev_ms === null
                  ? 'no correct guess'
                  : `${seconds(data.beat.jev_ms)} s`}
              </Text>
            </>
          ) : (
            <>
              <Text x={580} y={342} size={88} w={560}>
                {seconds(round.elapsed_ms)} s
              </Text>
              {round.outcome !== 'won' && (
                <Text x={584} y={444} size={20} color={coral} w={550}>
                  {round.outcome === 'skipped' ? 'SKIPPED' : 'STUMPED JEV'}
                </Text>
              )}
            </>
          )}
          {cost !== undefined && (
            <Text x={584} y={485} size={24} w={550}>
              Jev cost: {dollars(cost)}
            </Text>
          )}
        </>
      )}
      {data.kind === 'beat' && (
        <Text x={42} y={524} size={18}>
          Sketches from Google&apos;s Quick, Draw! dataset (CC BY 4.0)
        </Text>
      )}
      <Box x={40} y={551} w={1120} h={1} style={{ background: grey }} />
      <Text x={40} y={560} size={23}>
        Built by Eventum, a TypeSafe implementation partner
      </Text>
      <Text x={40} y={593} size={23}>
        {cardAddress()}
      </Text>
    </div>,
    {
      width: 1200,
      height: 630,
      fonts: [
        { name: 'Geist', data: geist, weight: 400, style: 'normal' },
        { name: 'Mono', data: mono, weight: 400, style: 'normal' },
      ],
      headers: {
        'Cache-Control': 'public, max-age=0, s-maxage=540',
        'Content-Type': 'image/png',
      },
    },
  )
}
