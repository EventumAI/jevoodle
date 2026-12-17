'use client'
import { useEffect, useId, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/jevoodle/local/Button'
import { PlayerName, usePlayerName } from './PlayerName'
import { competition } from './competition-api'
import { beatApi, BEAT_BOARD_RULE, beatScore, type BeatBoard } from './beat-api'

export function BeatBoardTable({
  board,
  onRefresh,
}: {
  board: BeatBoard
  onRefresh: () => void
}) {
  const editorId = useId(),
    editing = usePlayerName().editor === editorId
  const [message, setMessage] = useState('')
  const rows = [...board.entries]
  if (board.you && !rows.some((r) => r.player_hash === board.you!.player_hash))
    rows.push(board.you)
  return (
    <div className="flex flex-col gap-4">
      <p className="jev-your-rank typ-h5">
        {board.you
          ? `You: #${board.you.rank.toLocaleString()} of ${board.players.toLocaleString()}`
          : `${board.players ? `${board.players.toLocaleString()} players.` : 'Nobody yet.'} Finish a Beat Jev game to join the board.`}
      </p>
      {rows.length > 0 && (
        <div className="jev-board-scroll">
          <table className="jev-board typ-small">
            <caption className="sr-only">Beat Jev player rankings</caption>
            <thead>
              <tr>
                <th>Rank</th>
                <th>Name</th>
                <th>Score</th>
                <th>Seconds ahead</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const own = r.player_hash === board.you?.player_hash
                return (
                  <tr
                    key={r.player_hash}
                    className={own ? 'jev-own-row' : undefined}
                    aria-label={own ? 'Your ranking' : undefined}
                  >
                    <td>#{r.rank}</td>
                    <td colSpan={own && editing ? 4 : undefined}>
                      {own ? (
                        <PlayerName name={r.name} editorId={editorId} />
                      ) : (
                        r.name
                      )}
                    </td>
                    {!(own && editing) && (
                      <>
                        <td>{beatScore(r)}</td>
                        <td>{(r.margin_ms / 1000).toFixed(1)} s</td>
                        <td>
                          {r.named && !own && (
                            <Button
                              variant="ghost"
                              onClick={() =>
                                void competition
                                  .reportName(r.player_hash)
                                  .then(() => {
                                    setMessage('Reported. That name is gone.')
                                    onRefresh()
                                  })
                                  .catch(() =>
                                    setMessage(
                                      'The report could not save. Try again.',
                                    ),
                                  )
                              }
                            >
                              Report
                            </Button>
                          )}
                        </td>
                      </>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {message && (
        <p role="status" className="typ-small">
          {message}
        </p>
      )}
    </div>
  )
}
function ResultBoard({ period }: { period: 'daily' | 'alltime' }) {
  const [board, setBoard] = useState<BeatBoard>(),
    [error, setError] = useState(false),
    [revision, setRevision] = useState(0)
  const title =
    period === 'daily' ? 'Today’s leaderboard' : 'All-time leaderboard'
  useEffect(() => {
    let alive = true
    setError(false)
    void beatApi
      .board(period)
      .then((v) => {
        if (alive) setBoard({ ...v, entries: v.entries.slice(0, 10) })
      })
      .catch(() => {
        if (alive) setError(true)
      })
    return () => {
      alive = false
    }
  }, [period, revision])
  return (
    <section
      className="jev-result-board flex flex-col gap-4"
      aria-label={title}
    >
      <h3 className="typ-h5">{title}</h3>
      {board && (
        <BeatBoardTable
          board={board}
          onRefresh={() => setRevision((r) => r + 1)}
        />
      )}
      {error ? (
        <div role="status">
          <p>This board couldn’t load.</p>
          <Button variant="ghost" onClick={() => setRevision((r) => r + 1)}>
            Retry {period === 'daily' ? 'Today' : 'All-time'} board
          </Button>
        </div>
      ) : (
        !board && <p role="status">Loading the board…</p>
      )}
      <Link className="typ-small underline" href="/leaderboard?board=beat">
        Full leaderboard
      </Link>
    </section>
  )
}
export function BeatResultBoards() {
  return (
    <section
      className="jev-result-boards flex flex-col gap-6"
      aria-label="Beat Jev leaderboards"
    >
      <h2 className="typ-h3">Beat Jev leaderboards</h2>
      <div className="jev-result-boards-grid">
        <ResultBoard period="daily" />
        <ResultBoard period="alltime" />
      </div>
      <p className="typ-small text-pretty">{BEAT_BOARD_RULE}</p>
    </section>
  )
}
