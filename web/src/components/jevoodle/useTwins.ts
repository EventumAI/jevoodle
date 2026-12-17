'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, type Twin } from './api'
import { jitter, roundIsFinishing } from './recovery'
import type { RoundResult } from './Round'
export type TwinState = Twin | { status: 'timeout'; cost_usd?: number }
export const twinCostKnown = (twin?: TwinState) =>
  !!twin &&
  twin.status !== 'pending' &&
  twin.status !== 'timeout' &&
  typeof twin.cost_usd === 'number'
export function useTwins(results: RoundResult[]) {
  const ids = useMemo(
    () => [
      ...new Set(
        results
          .filter(
            (r) => r.outcome !== 'voided' && r.end.stored && r.end.drawing_id,
          )
          .map((r) => r.end.drawing_id!),
      ),
    ],
    [results],
  )
  const [twins, setTwins] = useState<Record<string, TwinState>>({})
  const latest = useRef(twins)
  const [retryNumber, setRetryNumber] = useState(0)
  function update(id: string, data: TwinState) {
    latest.current = { ...latest.current, [id]: data }
    setTwins(latest.current)
  }
  function retryTwin(id: string) {
    update(id, { status: 'pending', cost_usd: latest.current[id]?.cost_usd })
    setRetryNumber((n) => n + 1)
  }
  useEffect(() => {
    let alive = true
    const timers = new Set<ReturnType<typeof setTimeout>>()
    for (const [index, id] of ids.entries()) {
      if (latest.current[id] && latest.current[id].status !== 'pending')
        continue
      let done = false
      const deadline = setTimeout(() => {
        done = true
        if (alive)
          update(id, {
            status: 'timeout',
            cost_usd: latest.current[id]?.cost_usd,
          })
      }, 20000)
      timers.add(deadline)
      async function poll() {
        if (!alive || done) return
        if (!roundIsFinishing()) {
          try {
            const data = await api.twin(id)
            if (!alive || done) return
            update(id, data)
            if (data.status !== 'pending') {
              done = true
              clearTimeout(deadline)
              return
            }
          } catch {
            if (!alive || done) return
          }
        }
        timers.add(setTimeout(poll, jitter(1500)))
      }
      timers.add(setTimeout(poll, jitter(index * 80)))
    }
    return () => {
      alive = false
      timers.forEach(clearTimeout)
    }
  }, [ids, retryNumber])
  const settled = ids.every((id) => twins[id] && twins[id].status !== 'pending')
  const metered = settled && ids.every((id) => twinCostKnown(twins[id]))
  const fingerprintCost = ids.reduce(
    (sum, id) => sum + (twins[id]?.cost_usd || 0),
    0,
  )
  return { twins, settled, metered, fingerprintCost, retryTwin }
}
