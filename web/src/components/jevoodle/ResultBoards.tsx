'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/jevoodle/local/Button'
import { competition, type Board, type Daily } from './competition-api'
import { BoardTable } from './Competition'

function ResultBoard({
  kind,
  revision,
  refresh,
}: {
  kind: 'daily' | 'alltime'
  revision: number
  refresh: () => void
}) {
  const [board, setBoard] = useState<Board>()
  const [attempt, setAttempt] = useState(0)
  const [failed, setFailed] = useState(false)
  const title =
    kind === 'daily' ? 'Today’s leaderboard' : 'All-time leaderboard'
  useEffect(() => {
    let alive = true
    setFailed(false)
    void competition
      .board(kind)
      .then((value) => {
        if (alive) {
          setBoard({
            ...value,
            entries: value.entries.slice(0, 10),
          })
        }
      })
      .catch(() => {
        if (alive) setFailed(true)
      })
    return () => {
      alive = false
    }
  }, [kind, revision, attempt])
  return (
    <section
      className="jev-result-board flex flex-col gap-4"
      aria-label={title}
    >
      <h3 className="typ-h5 text-balance">{title}</h3>
      {board ? (
        <BoardTable
          board={board}
          daily={kind === 'daily'}
          alltime={kind === 'alltime'}
          onRefresh={refresh}
          compact
        />
      ) : failed ? (
        <div className="flex flex-col gap-3" role="status">
          <p className="typ-small">This board couldn’t load.</p>
          <Button
            variant="ghost"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Retry {kind === 'daily' ? 'Daily' : 'All-time'} board
          </Button>
        </div>
      ) : (
        <p className="typ-small" role="status">
          Loading the board…
        </p>
      )}
      <Link className="typ-small underline" href="/leaderboard">
        Full leaderboard
      </Link>
    </section>
  )
}
export function ResultBoards({ onDaily }: { onDaily: () => void }) {
  const [daily, setDaily] = useState<Daily>()
  const [failed, setFailed] = useState(false)
  const [revision, setRevision] = useState(0)
  const refresh = () => setRevision((value) => value + 1)
  useEffect(() => {
    let alive = true
    setFailed(false)
    void competition
      .daily()
      .then((value) => {
        if (alive) setDaily(value)
      })
      .catch(() => {
        if (alive) setFailed(true)
      })
    return () => {
      alive = false
    }
  }, [revision])
  return (
    <section
      className="jev-result-boards flex flex-col gap-6"
      aria-label="Results leaderboards"
    >
      <h2 className="typ-h3 text-balance">Leaderboards</h2>
      {failed && (
        <div className="flex flex-col gap-3" role="status">
          <p className="typ-small">Your Daily status couldn’t load.</p>
          <Button variant="ghost" onClick={refresh}>
            Retry Daily status
          </Button>
        </div>
      )}
      <div className="jev-result-boards-grid">
        <ResultBoard
          kind="daily"
          revision={revision}
          refresh={refresh}
        />
        <ResultBoard
          kind="alltime"
          revision={revision}
          refresh={refresh}
        />
      </div>
      {daily && !daily.result?.finished && (
        <Button variant="secondary" className="self-start" onClick={onDaily}>
          Play today&apos;s Daily
        </Button>
      )}
    </section>
  )
}
