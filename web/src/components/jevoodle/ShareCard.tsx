'use client'
import { useEffect, useState } from 'react'
import Image from 'next/image'
import { beatTime } from './beat-api'
import { dollars } from './recovery'
import { shareUrl, type Stroke } from './api'
import { ShareMenu } from './ShareMenu'
import { cardAddress, shareCopy, shareTitle, type PublicShare } from './sharing'
import { fromPublicCard, toPublicCard, isGame, type Card } from './card-data'
export type { ShareResult, ShareGame } from './card-data'
export function shareText(result: Card) {
  return `${shareCopy(toPublicCard(result))} ${shareUrl()}`
}
export async function makeShareCard(result: Card): Promise<Blob> {
  await document.fonts.ready
  const canvas = document.createElement('canvas')
  canvas.width = 1200
  canvas.height = 630
  const c = canvas.getContext('2d')!
  const style = getComputedStyle(document.documentElement)
  const ink = style.getPropertyValue('--text-black').trim() || '#110828'
  const paper = style.getPropertyValue('--bg-white').trim() || '#f0f3f7'
  const coral = style.getPropertyValue('--bg-coral').trim() || '#f35e5c'
  const grey = style.getPropertyValue('--text-grey').trim() || '#696475'
  const family = style.getPropertyValue('--font-primary').trim() || 'sans-serif'
  function text(
    value: string,
    x: number,
    y: number,
    size: number,
    color = ink,
    weight = 500,
    max = 1100,
  ) {
    c.fillStyle = color
    c.font = `${weight} ${size}px ${family}`
    c.fillText(value, x, y, max)
  }
  function drawing(strokes: Stroke[], x: number, y: number, size: number) {
    c.save()
    c.translate(x, y)
    c.scale(size / 1000, size / 1000)
    c.strokeStyle = ink
    c.lineWidth = 10
    c.lineCap = 'round'
    c.lineJoin = 'round'
    for (const s of strokes) {
      c.beginPath()
      s.x.forEach((v, i) => (i ? c.lineTo(v, s.y[i]) : c.moveTo(v, s.y[i])))
      if (s.x.length === 1) c.lineTo(s.x[0] + 0.1, s.y[0] + 0.1)
      c.stroke()
    }
    c.restore()
  }
  function frame(x: number, y: number, w: number, h: number) {
    c.fillStyle = '#fff'
    c.fillRect(x, y, w, h)
    c.strokeStyle = ink
    c.lineWidth = 2
    c.strokeRect(x, y, w, h)
  }
  c.fillStyle = paper
  c.fillRect(0, 0, 1200, 630)
  c.fillStyle = coral
  c.fillRect(0, 0, 12, 630)
  if (isGame(result) && result.competition) {
    const d = result.competition
    text(shareTitle(d), 42, 80, 46)
    text('Jevoodle.', 42, 140, 32, coral)
    if (d.kind === 'beat' && d.verified) {
      frame(42, 165, 350, 350)
      drawing(d.strokes || [], 55, 178, 324)
      d.results?.forEach((r, i) => {
        const y = 192 + i * 54
        text(r.label, 425, y, 23, ink, 600, 260)
        text(`You: ${beatTime(r.player_ms)}`, 700, y, 21, ink, 500, 270)
        text(`Jev: ${beatTime(r.jev_ms)}`, 1000, y, 21, ink, 500, 165)
      })
      text(
        "Sketches from Google's Quick, Draw! dataset (CC BY 4.0)",
        42,
        540,
        18,
      )
    } else if (d.kind === 'daily') {
      const colors: Record<string, string> = {
        '🟩': '#22a06b',
        '🟨': '#d9b834',
        '🟧': '#d8793b',
        '🟥': '#c74744',
      }
      Array.from(d.grid || '').forEach((square, i) => {
        c.fillStyle = colors[square] || grey
        c.fillRect(42 + i * 150, 190, 125, 125)
      })
      text(`${(d.score || 0).toLocaleString('en-US')} points`, 42, 410, 66)
      text(
        `${d.rank ? `Rank #${d.rank}` : 'Unranked'}${d.streak ? ` · ${d.streak} day streak` : ''}`,
        42,
        475,
        28,
      )
    } else {
      text(`You: ${(d.score || 0).toLocaleString('en-US')}`, 42, 265, 64)
      text(
        `${d.creator || 'Your friend'}: ${(d.creator_score || 0).toLocaleString('en-US')}`,
        42,
        365,
        48,
      )
      text('Same six words. Your turn?', 42, 470, 32)
    }
  } else if (isGame(result)) {
    const wins = result.rounds.filter((r) => r.won)
    text(
      `Jev guessed ${wins.length} of ${result.rounds.length}`,
      40,
      61,
      44,
      ink,
      600,
    )
    text('Jevoodle.', 970, 57, 32, coral, 600, 195)
    const average = wins.length
      ? `${(wins.reduce((n, r) => n + r.elapsed, 0) / wins.length / 1000).toFixed(1)} s average to guess`
      : `${result.rounds.length} little mysteries.`
    text(average, 42, 100, 24)
    if (result.cost !== undefined)
      text(
        `${result.costScope === 'guesses' ? 'Jev cost of the guesses' : 'Jev cost for this game'}: ${dollars(result.cost)}`,
        700,
        100,
        24,
      )
    result.rounds.slice(0, 6).forEach((r, i) => {
      const x = 40 + (i % 3) * 380,
        y = 122 + Math.floor(i / 3) * 202
      frame(x, y, 360, 186)
      drawing(r.strokes, x + 20, y + 12, 152)
      text(r.word, x + 190, y + 60, 23, ink, 600, 155)
      text(`${(r.elapsed / 1000).toFixed(1)} s`, x + 190, y + 104, 30)
      text(
        r.won
          ? 'GOT IT'
          : r.outcome === 'skipped'
            ? 'SKIPPED'
            : r.outcome === 'voided'
              ? 'NOT COUNTED'
              : 'STUMPED',
        x + 190,
        y + 145,
        17,
        r.won ? coral : grey,
      )
      c.strokeStyle = r.won ? coral : grey
      c.lineWidth = 5
      c.lineCap = 'round'
      c.beginPath()
      if (r.won) {
        c.moveTo(x + 317, y + 22)
        c.lineTo(x + 326, y + 31)
        c.lineTo(x + 342, y + 12)
      } else {
        c.moveTo(x + 325, y + 15)
        c.lineTo(x + 340, y + 30)
        c.moveTo(x + 340, y + 15)
        c.lineTo(x + 325, y + 30)
      }
      c.stroke()
    })
  } else if (result.lesson) {
    const title = shareTitle(toPublicCard(result))
    text(title, 40, 56, title.length > 55 ? 28 : 34, ink, 600, 1120)
    text(
      result.lesson.kind === 'teach'
        ? 'My 3 examples'
        : 'How your friend drew it',
      42,
      98,
      20,
      grey,
    )
    result.lesson.examples.slice(0, 3).forEach((strokes, i) => {
      frame(42 + i * 170, 115, 150, 125)
      drawing(strokes, 65 + i * 170, 120, 115)
    })
    frame(42, 260, 488, 270)
    drawing(result.strokes, 155, 270, 250)
    text('THE TEST', 62, 292, 18, grey)
    text('Jevoodle.', 580, 120, 48, ink, 600)
    const trail =
      result.guesses.length > 3
        ? [
            result.guesses[0],
            '… ' + result.guesses.at(-2),
            result.guesses.at(-1)!,
          ]
        : result.guesses
    trail.forEach((guess, i) => {
      const last = i === trail.length - 1 && result.won && guess === result.word
      text(
        last ? `${guess!.toUpperCase()}!` : `${guess}?`,
        584,
        175 + i * 48,
        28,
        last ? coral : ink,
        600,
        540,
      )
    })
    text(`${(result.elapsed / 1000).toFixed(1)} s`, 580, 395, 80, ink, 600)
    text('Taught with 3 drawings. No training.', 584, 450, 23, ink, 500, 550)
    if (result.cost !== undefined)
      text(`Jev cost: ${dollars(result.cost)}`, 584, 500, 24)
  } else {
    // A sketchbook page, including binding holes, keeps the doodle the hero.
    frame(42, 36, 488, 480)
    c.strokeStyle = coral
    c.lineWidth = 1
    c.beginPath()
    c.moveTo(80, 36)
    c.lineTo(80, 516)
    c.stroke()
    for (let y = 67; y < 490; y += 49) {
      c.fillStyle = paper
      c.beginPath()
      c.arc(60, y, 5, 0, Math.PI * 2)
      c.fill()
    }
    drawing(result.strokes, 97, 60, 412)
    text(result.word, 100, 499, 26, ink, 600, 400)
    text('Jevoodle.', 580, 86, 58, ink, 600)
    text('JEV’S GUESSING TRAIL', 584, 131, 18, grey)
    const guesses = result.guesses.length
      ? [...result.guesses]
      : ['Still wondering']
    if (!result.beat && result.won && guesses.at(-1) !== result.word)
      guesses.push(result.word)
    // Three readable moments from a potentially long trail. An ellipsis makes
    // omitted guesses explicit instead of shrinking the type to illegibility.
    const trail =
      guesses.length > 3
        ? [guesses[0], '… ' + guesses.at(-2)!, guesses.at(-1)!]
        : guesses
    trail.forEach((guess, i) => {
      const last =
          i === trail.length - 1 &&
          result.won &&
          (!result.beat || guess === result.word),
        y = 151 + i * 62
      const value = last ? `${guess.toUpperCase()}!` : `${guess}?`
      c.font = `600 27px ${family}`
      const width = Math.min(
        540,
        Math.max(144, c.measureText(value).width + 34),
      )
      c.fillStyle = last ? coral : '#fff'
      c.strokeStyle = ink
      c.lineWidth = 1.5
      c.beginPath()
      c.roundRect(582, y, width, 46, 10)
      c.fill()
      c.stroke()
      c.beginPath()
      c.moveTo(603, y + 46)
      c.lineTo(599, y + 54)
      c.lineTo(618, y + 46)
      c.fill()
      c.stroke()
      text(value, 598, y + 32, 27, ink, 600, 505)
    })
    if (result.beat) {
      text(
        `You: ${result.beat.player === null ? 'no guess' : `${(result.beat.player / 1000).toFixed(1)} s`}`,
        582,
        408,
        46,
        ink,
        600,
      )
      text(
        `Jev: ${result.beat.jev === null ? 'no guess' : `${(result.beat.jev / 1000).toFixed(1)} s`}`,
        584,
        452,
        28,
      )
    } else {
      text(`${(result.elapsed / 1000).toFixed(1)} s`, 575, 431, 100, ink, 600)
      if (!result.won)
        text(
          result.outcome === 'skipped' ? 'SKIPPED' : 'STUMPED JEV',
          584,
          463,
          20,
          coral,
          600,
        )
    }
    if (result.cost !== undefined)
      text(
        `${result.costScope === 'guesses' ? 'Jev cost of the guesses' : 'Jev cost'}: ${dollars(result.cost)}`,
        584,
        501,
        24,
      )
  }
  c.strokeStyle = ink
  c.lineWidth = 1
  c.beginPath()
  c.moveTo(40, 551)
  c.lineTo(1160, 551)
  c.stroke()
  text('Built by Eventum, a TypeSafe implementation partner', 40, 580, 23)
  text(cardAddress(), 40, 612, 23)
  if (!isGame(result) && result.beat)
    text("Sketches from Google's Quick, Draw! dataset (CC BY 4.0)", 42, 540, 18)
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) =>
        blob ? resolve(blob) : reject(new Error('Could not create card')),
      'image/png',
    ),
  )
}
export function ShareCard({
  result,
  game = false,
  autoOpen = 0,
}: {
  result: Card
  game?: boolean
  autoOpen?: number
}) {
  const [publicData, setPublicData] = useState<PublicShare>(),
    [card, setCard] = useState<{ blob: Blob; url: string }>(),
    [error, setError] = useState('')
  const effective = publicData ? fromPublicCard(publicData) : result
  // Beat's local strokes always come from the bundled Quick, Draw! replay.
  if (publicData?.kind === 'beat' && !isGame(effective) && !isGame(result)) {
    effective.strokes = result.strokes
    effective.guesses = result.guesses
    effective.elapsed = result.elapsed
  }
  useEffect(() => {
    let cancelled = false,
      url: string | undefined
    makeShareCard(effective)
      .then((blob) => {
        if (!cancelled) {
          url = URL.createObjectURL(blob)
          setCard({ blob, url })
        }
      })
      .catch(() => {
        if (!cancelled) setError('The card could not be made. Try again.')
      })
    return () => {
      cancelled = true
      if (url) URL.revokeObjectURL(url)
    }
    // Public records replace the local fallback only after a share is created.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, publicData])
  const label =
    isGame(result) && result.competition
      ? result.competition.kind === 'beat'
        ? 'Share the outcome'
        : 'Share your result'
      : game
        ? 'Share my game'
        : !isGame(result) && result.lesson
          ? 'Share your result'
          : !isGame(result) && result.beat
            ? 'Share the outcome'
            : 'Share your doodle'
  return (
    <section
      className="jev-share flex flex-col gap-4"
      aria-label={game ? 'Game share card' : 'Share card'}
    >
      <ShareMenu
        result={result}
        card={card}
        label={label}
        autoOpen={autoOpen}
        onPublic={(data) => {
          setCard(undefined)
          setPublicData(data)
        }}
      />
      <details
        open={!game && (isGame(result) || result.lesson?.kind !== 'challenge')}
      >
        <summary className="typ-small">
          {game
            ? 'Preview game card'
            : (
                  isGame(result)
                    ? result.competition?.kind === 'beat'
                    : result.beat
                )
              ? 'Preview the card'
              : 'Your doodle card'}
        </summary>
        {card && (
          <Image
            data-testid={game ? 'game-share-card' : 'share-card'}
            src={card.url}
            alt={
              game
                ? 'Jevoodle game share card'
                : shareTitle(toPublicCard(effective))
            }
            width={1200}
            height={630}
            unoptimized
            className="mt-4 w-full h-auto border border-border-grey"
          />
        )}
      </details>
      <p className="typ-tiny" role="status">
        {error}
      </p>
    </section>
  )
}
