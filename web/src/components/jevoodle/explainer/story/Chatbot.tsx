'use client'
import { useRef } from 'react'
import { Figure } from '../shared'
import {
  Again,
  answers,
  Jev,
  Odds,
  oddsText,
  Paper,
  usePlayOnce,
} from './parts'

export const chatbotReply =
  'Oh, I love this one! It’s a romantic comedy with a science fiction twist. The toaster plays it cool. Want me to write the opening scene?'

export function Chatbot() {
  const ref = useRef<HTMLDivElement>(null)
  const { elapsed, replay } = usePlayOnce(ref, 3000)
  const pitch = answers.movie.pitches[0]
  return (
    <div ref={ref}>
      <Figure
        id="chatbot"
        alt={`For “${pitch.pitch}” a chatbot writes a conversational reply word by word over 3 seconds. Jev gives all four numbers together: ${oddsText(pitch.odds)}.`}
      >
        <div className="st-chat-input">
          <Paper>
            <p className="typ-h5">“{pitch.pitch}”</p>
          </Paper>
          <p className="typ-h6">{answers.movie.question}</p>
        </div>
        <div className="st-chat-fork" aria-hidden="true" />
        <div className="st-chat-panels">
          <div className="st-chat-sheet">
            <h3 className="typ-h5">A chatbot writes</h3>
            <div className="st-chat-bubble typ-large">
              <span className="st-chat-reserve" aria-hidden="true">
                {chatbotReply}
              </span>
              <span className="st-chat-written">
                {chatbotReply.slice(
                  0,
                  Math.floor((chatbotReply.length * elapsed) / 3000),
                )}
                <span aria-hidden="true" className="st-caret">
                  │
                </span>
              </span>
            </div>
            <p className="typ-tiny">Our example of a chatbot’s reply</p>
          </div>
          <div className="st-chat-sheet">
            <h3 className="typ-h5 st-with-jev">
              <Jev />
              Jev gives numbers
            </h3>
            <Odds rows={pitch.odds} progress={elapsed >= 500 ? 1 : 0} />
            <p className="typ-h6">That’s the whole answer.</p>
          </div>
        </div>
        <Again replay={replay} />
      </Figure>
    </div>
  )
}
