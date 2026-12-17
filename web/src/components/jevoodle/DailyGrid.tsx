const colors: Record<string, string> = {
  '🟩': '#22a06b',
  '🟨': '#d9b834',
  '🟧': '#d8793b',
  '🟥': '#c74744',
}
const meanings: Record<string, string> = {
  '🟩': 'guessed under 5 seconds',
  '🟨': 'guessed in 5 to 12 seconds',
  '🟧': 'guessed over 12 seconds',
  '🟥': 'missed',
}
export function DailyGrid({ grid }: { grid: string }) {
  return (
    <div
      className="jev-daily-grid"
      role="img"
      aria-label={`Daily result grid: ${Array.from(grid)
        .map((v, i) => `word ${i + 1} ${meanings[v] || 'unplayed'}`)
        .join(', ')}`}
    >
      {Array.from(grid).map((v, i) => (
        <span
          key={i}
          aria-hidden="true"
          style={{ background: colors[v] || '#696475' }}
        />
      ))}
    </div>
  )
}
