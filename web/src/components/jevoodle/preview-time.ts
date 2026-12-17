// Never let a cached image outlive the puzzle, including Chicago DST changes.
export function dailyPreviewAge(resetsAt: string, now = Date.now()) {
  return Math.max(
    0,
    Math.min(300, Math.floor((Date.parse(resetsAt) - now) / 1000)),
  )
}
