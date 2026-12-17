import 'server-only'
import { cache } from 'react'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { API_BASE } from './api'
import type { PublicShare } from './sharing'
import type { MeasuredSketch } from './beat-data'
export const getShare = cache(
  async (id: string): Promise<PublicShare | null> => {
    if (!/^[A-Za-z0-9_-]{10}$/.test(id)) return null
    const base =
      API_BASE === 'mock' ? process.env.JEVOODLE_MOCK_ORIGIN : API_BASE
    if (!base) throw new Error('Share service is not configured')
    const response = await fetch(`${base}/v1/share/${encodeURIComponent(id)}`, {
      next: { revalidate: 60 },
      signal: AbortSignal.timeout(15000),
    })
    if (response.status === 404) return null
    if (!response.ok) throw new Error('The share service could not answer')
    const data: PublicShare = await response.json()
    if (data.kind === 'daily' && Array.isArray(data.rounds))
      data.rounds = data.rounds.map((r) => ({
        ...r,
        elapsed_ms: r.server_ms ?? r.elapsed_ms,
        trail: r.trail || [],
      }))
    if (data.kind === 'beat' && data.beat) {
      const root = path.join(process.cwd(), 'public/jevoodle')
      const index = JSON.parse(
        await readFile(path.join(root, 'beat.json'), 'utf8'),
      )
      const file = index.files.find(
        (f: { word: string }) => f.word === data.beat!.word,
      )
      if (file) {
        const content = JSON.parse(
          await readFile(path.join(root, file.path), 'utf8'),
        )
        const sketch: MeasuredSketch | undefined = content.drawings.find(
          (s: MeasuredSketch) => s.id === data.beat!.sketch_id,
        )
        if (sketch) {
          data.strokes = sketch.strokes
          data.trail = sketch.timeline
            .map((t) => t.top3[0]?.label)
            .filter((word, i, all) => word && (i === 0 || word !== all[i - 1]))
          data.word = sketch.word
          data.elapsed_ms = data.beat.player_ms || 0
          data.outcome = data.beat.jev_ms === null ? 'timeout' : 'won'
        }
      }
    }
    return data
  },
)
