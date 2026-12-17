'use client'
import { useRef } from 'react'
import { partial } from '../../strokes'
import { Figure } from '../shared'
import {
  Again,
  answers,
  arrival,
  capital,
  Jev,
  Odds,
  oddsText,
  Paper,
  usePlayOnce,
} from './parts'

export function Game() {
  const ref = useRef<HTMLDivElement>(null)
  const { elapsed, replay } = usePlayOnce(ref, 4800)
  const game = answers.game
  const at = (elapsed / 4600) * game.end
  const guesses = game.guesses.filter((g) => g.t <= at)
  const current = guesses.at(-1)
  return (
    <div ref={ref}>
      <Figure
        id="game"
        alt={`A recorded ${game.word} doodle is drawn over 4.8 seconds. The game takes ${game.guesses.length} pictures and Jev gives 50 words numbers each time. The final top three are ${oddsText(game.guesses.at(-1)!.top3)}. The last two guesses put ${game.word} first, so you win.`}
      >
        <div className="st-game-steps">
          <div className="st-game-step">
            <span className="typ-caption">1</span>
            <h3 className="typ-h6">You draw</h3>
            <p className="typ-small st-game-note" aria-hidden="true">
              &nbsp;
            </p>
            <Paper
              strokes={partial(game.strokes, at)}
              frame={game.strokes}
              className="st-game-area"
            />
          </div>
          <div className="st-game-step">
            <span className="typ-caption">2</span>
            <h3 className="typ-h6">The game takes a picture</h3>
            <p className="typ-small st-game-note">Up to four times a second</p>
            <div className="st-game-area st-film" aria-hidden="true">
              {game.guesses.map((g, i) => (
                <div key={i} data-frame-taken={g.t <= at}>
                  <Paper
                    strokes={g.t <= at ? partial(game.strokes, g.t) : []}
                    frame={game.strokes}
                  />
                </div>
              ))}
            </div>
          </div>
          <div className="st-game-step">
            <span className="typ-caption">3</span>
            <h3 className="typ-h6">Jev gives all 50 words a number</h3>
            <p className="typ-small st-game-note">Top three shown</p>
            <div className="st-game-area st-stack">
              <Jev />
              <div
                style={arrival(elapsed, (game.guesses[0].t / game.end) * 4600)}
              >
                <Odds quick rows={current?.top3 ?? game.guesses[0].top3} />
              </div>
            </div>
          </div>
          <div className="st-game-step">
            <span className="typ-caption">4</span>
            <h3 className="typ-h6">The right word on top, twice in a row</h3>
            <p className="typ-small st-game-note" aria-hidden="true">
              &nbsp;
            </p>
            <div className="st-game-area st-game-win">
              <div className="st-win-checks" aria-hidden="true">
                {game.guesses.slice(-2).map((g, i) => (
                  <div key={i}>
                    <span
                      className="typ-h6"
                      style={arrival(elapsed, (g.t / game.end) * 4600)}
                    >
                      {capital(game.word)} <span>✓</span>
                    </span>
                  </div>
                ))}
              </div>
              <p
                className="typ-h3"
                data-game-win
                style={arrival(elapsed, 4600)}
              >
                You win!
              </p>
            </div>
          </div>
        </div>
        <Again replay={replay} />
      </Figure>
    </div>
  )
}
