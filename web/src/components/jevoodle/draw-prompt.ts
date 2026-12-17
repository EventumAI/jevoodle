// Reviewed against all 100 labels in server/data/decks.json on December 12,
// 2026. These are grammar overrides, not a playable deck or fallback word list.
export const DRAW_ARTICLE_OVERRIDES: Record<string, '' | 'a' | 'an'> = {
  rollerskates: '',
  stairs: '',
  scissors: '',
  pants: '',
  grapes: '',
  'ice cream': '',
}
export function drawPrompt(label: string, taught = false) {
  if (taught) return `Draw “${label}”`
  const article = /^the\s/i.test(label)
    ? ''
    : (DRAW_ARTICLE_OVERRIDES[label.toLowerCase()] ??
      (/^[aeiou]/i.test(label) ? 'an' : 'a'))
  return `Draw ${article ? article + ' ' : ''}${label}`
}
