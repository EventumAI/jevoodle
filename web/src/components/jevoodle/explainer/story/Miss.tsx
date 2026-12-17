import { Figure } from '../shared'
import { answers, Odds, oddsText, Paper } from './parts'
export function Miss() {
  const item = answers.miss
  return (
    <Figure
      id="miss"
      alt={`This doodle is a ${item.word}, but Jev’s top answer is ${item.odds[0].label}. Its recorded answers are ${oddsText(item.odds)}.`}
    >
      <div className="st-miss-layout">
        <Paper strokes={item.strokes} />
        <Odds rows={item.odds} />
      </div>
    </Figure>
  )
}
