import { Figure } from '../shared'
export function Facts() {
  return (
    <Figure
      id="facts"
      alt="A typical answer takes 0.11 seconds. About one dollar pays for 27,000 guesses. Jev named about four out of five finished doodles correctly with 50 words to choose from."
    >
      <div className="st-facts">
        {[
          ['0.11 seconds', 'for a typical answer'],
          ['27,000 guesses', 'for about $1'],
          ['4 out of 5', 'finished doodles named right'],
        ].map(([number, words]) => (
          <div className="st-stack" key={number}>
            <p className="typ-h3 st-fact-wide">{number}</p>
            <p className="typ-h4 st-fact-phone">{number}</p>
            <p className="typ-small">{words}</p>
          </div>
        ))}
      </div>
    </Figure>
  )
}
