import { Jev } from './parts'
export function Comparison() {
  const rows = [
    ['What it can say', 'Anything', 'Only the answers you allow'],
    [
      'What it’s trained for',
      'Writing replies people like',
      'Getting the odds right',
    ],
    [
      'What it’s good for',
      'Writing, chatting, working things out',
      'Quick judgments, thousands of them',
    ],
  ]
  return (
    <table className="st-comparison typ-regular">
      <caption className="st-sr">
        How a chatbot like ChatGPT compares with Jev
      </caption>
      <thead>
        <tr>
          <td className="st-comparison-empty" />
          <th scope="col">A chatbot like ChatGPT</th>
          <th scope="col">
            <span className="st-comparison-jev">
              <Jev />
              <span>Jev</span>
            </span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([name, chat, jev]) => (
          <tr key={name}>
            <th scope="row">{name}</th>
            <td>{chat}</td>
            <td>{jev}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
