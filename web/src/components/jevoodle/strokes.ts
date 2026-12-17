import type { Stroke } from './api'
export const pointCount = (strokes: Stroke[]) =>
  strokes.reduce((n, s) => n + s.x.length, 0)
// Iterative Ramer-Douglas-Peucker preserves original timing and stroke ends.
export function simplify(stroke: Stroke, epsilon = 2): Stroke {
  const n = stroke.x.length
  if (n < 3) return stroke
  const keep = new Set([0, n - 1]),
    stack = [[0, n - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()!
    const dx = stroke.x[b] - stroke.x[a],
      dy = stroke.y[b] - stroke.y[a]
    let far = epsilon * epsilon,
      index = -1
    for (let i = a + 1; i < b; i++) {
      const ratio =
        dx || dy
          ? Math.max(
              0,
              Math.min(
                1,
                ((stroke.x[i] - stroke.x[a]) * dx +
                  (stroke.y[i] - stroke.y[a]) * dy) /
                  (dx * dx + dy * dy),
              ),
            )
          : 0
      const distance =
        (stroke.x[i] - stroke.x[a] - ratio * dx) ** 2 +
        (stroke.y[i] - stroke.y[a] - ratio * dy) ** 2
      if (distance > far) {
        far = distance
        index = i
      }
    }
    if (index >= 0) {
      keep.add(index)
      stack.push([a, index], [index, b])
    }
  }
  const indices = [...keep].sort((a, b) => a - b)
  return {
    x: indices.map((i) => stroke.x[i]),
    y: indices.map((i) => stroke.y[i]),
    t: indices.map((i) => stroke.t[i]),
  }
}
export function packet(strokes: Stroke[]) {
  return strokes.map((s) => simplify(s))
}
export function path(s: Stroke) {
  if (!s.x.length) return ''
  if (s.x.length === 1) return `M${s.x[0]},${s.y[0]}l0.1,0.1`
  return s.x.map((x, i) => `${i ? 'L' : 'M'}${x},${s.y[i]}`).join(' ')
}
export function partial(strokes: Stroke[], ms: number): Stroke[] {
  return strokes
    .map((s) => {
      const count = s.t.filter((t) => t <= ms).length
      return {
        x: s.x.slice(0, count),
        y: s.y.slice(0, count),
        t: s.t.slice(0, count),
      }
    })
    .filter((s) => s.x.length)
}
