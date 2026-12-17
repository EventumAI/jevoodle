import type { Odds, Ranked, Stroke, Word } from './api'
export type BeatSketch = {
  id: string
  word: string
  label: string
  strokes: Stroke[]
  options: Word[]
  timeline: { ms: number; odds: Odds }[]
  source?: string
}
// Experiment A7 serializes measured probabilities, not the API response shape.
export type MeasuredSketch = {
  id: string
  word: string
  word_id: string
  duration_ms: number
  strokes: Stroke[]
  options: Word[]
  source: string
  buzz_ms: number | null
  timeline: {
    t: number
    top3: Ranked[]
    target_p: number
    target_rank: number
    confidence: number
  }[]
}
type BeatFile = {
  drawings?: MeasuredSketch[]
  sketches?: BeatSketch[]
  files?: (string | { path?: string; url?: string; word?: string })[]
}
export function normalizeSketch(s: MeasuredSketch): BeatSketch {
  return {
    id: s.id,
    word: s.word_id,
    label: s.word,
    strokes: s.strokes,
    options: s.options,
    source: s.source,
    timeline: s.timeline.map((t) => ({
      ms: t.t,
      odds: {
        ranked: t.top3,
        target: { rank: t.target_rank, p: t.target_p },
        confidence: t.confidence,
        choice: t.top3[0]?.id || '',
      },
    })),
  }
}
function shuffled<T>(items: T[]) {
  const copy = [...items]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy
}
export async function loadBeat(
  signal?: AbortSignal,
  count = 6,
): Promise<BeatSketch[]> {
  async function read(url: string): Promise<BeatFile | BeatSketch[]> {
    const response = await fetch(url, { signal })
    if (!response.ok) throw new Error('Could not load sketches')
    return response.json()
  }
  function sketches(data: BeatFile | BeatSketch[]): BeatSketch[] {
    if (Array.isArray(data)) return data
    return data.drawings?.map(normalizeSketch) || data.sketches || []
  }
  let url = '/jevoodle/beat.json'
  let data: BeatFile | BeatSketch[]
  try {
    data = await read(url)
  } catch (error) {
    if (signal?.aborted) throw error
    url = '/jevoodle/index.json'
    data = await read(url)
  }
  const files = !Array.isArray(data) && data.files
  if (files) {
    // Fetch one word file per round, never all 400 drawings up front.
    const selected = shuffled(files).slice(0, count)
    const rounds = await Promise.all(
      selected.map(async (file) => {
        const path = typeof file === 'string' ? file : file.path || file.url
        if (!path) throw new Error('Sketch index path is missing')
        const choices = sketches(
          await read(new URL(path, new URL(url, location.origin)).pathname),
        )
        return shuffled(choices.filter(jevGetsIt))[0]
      }),
    )
    if (rounds.length < count || rounds.some((s) => !s))
      throw new Error('Sketch file is incomplete')
    return rounds
  }
  const rounds = shuffled(sketches(data).filter(jevGetsIt)).slice(0, count)
  if (rounds.length < count) throw new Error('Sketch file is incomplete')
  return rounds
}
export function buzzTime(sketch: BeatSketch): number | null {
  const i = sketch.timeline.findIndex(
    (look, i, all) =>
      look.odds.choice === sketch.word &&
      look.odds.confidence >= 0.5 &&
      all[i + 1]?.odds.choice === sketch.word,
  )
  return i < 0 ? null : sketch.timeline[i].ms
}
// Beat Jev and the start-page demo only use sketches Jev gets right: it names the word, and the word is
// still its top guess when the drawing is finished. Shared links can still open any sketch in the files.
export function jevGetsIt(sketch: BeatSketch): boolean {
  return (
    buzzTime(sketch) !== null &&
    sketch.timeline.at(-1)!.odds.choice === sketch.word
  )
}
