import type { Comparison } from './competition-api'
import type { Stroke, Outcome } from './api'
export const PUBLIC_BASE = (
  process.env.NEXT_PUBLIC_JEVOODLE_PUBLIC_BASE || 'http://localhost:3000'
).replace(/\/+$/, '')
export const X_VIA = 'EventumAI'
export type VideoSite =
  'x' | 'facebook' | 'linkedin' | 'instagram' | 'tiktok' | 'whatsapp'
export const videoCaption = (text: string, url: string) =>
  text.endsWith('jevoodle.com/daily') ? text : `${text} ${url}`
export const SHARE_DESCRIPTION =
  "Draw for Jev, TypeSafe's AI model, and watch it guess while you draw. Jevoodle, built by Eventum."
export type ShareKind =
  'doodle' | 'game' | 'teach' | 'challenge' | 'beat' | 'daily' | 'duel'
export type ShareEvent =
  | 'x'
  | 'facebook'
  | 'whatsapp'
  | 'linkedin'
  | 'copy_link'
  | 'copy_text'
  | 'download'
  | 'native'
  | 'view'
  | 'play'
export type BeatShare = {
  sketch_id: string
  word: string
  player_ms: number | null
  jev_ms: number | null
  player_correct: boolean
}
export type ShareRequest = {
  client_id: string
  kind: ShareKind
  game_id?: string
  drawing_id?: string
  teach_id?: string
  trail?: string[]
  beat?: BeatShare
  beat_game_id?: string
}
export type PublicRound = {
  word: string
  outcome: Outcome | 'voided'
  elapsed_ms: number
  server_ms?: number
  score?: number
  score_reason?: string
  trail: string[]
  strokes?: Stroke[]
  cost_usd?: number
}
export type PublicShare = Partial<PublicRound> & {
  kind: ShareKind
  verified?: boolean
  beats?: number
  margin_ms?: number
  results?: {
    word_id: string
    label: string
    correct: boolean
    player_ms: number | null
    jev_ms: number
  }[]
  share_id?: string
  rounds?: PublicRound[] | number
  day?: string
  number?: number
  grid?: string
  score?: number
  creator_score?: number
  creator?: string | null
  challenge_id?: string
  compare?: Comparison[]
  solved?: number
  rank?: number | null
  streak?: number
  text?: string
  name?: string | null
  examples?: Stroke[][]
  teach_id?: string
  test?: Omit<PublicRound, 'word'> & { word?: string }
  beat?: BeatShare
}
export type Lesson = {
  kind: 'teach' | 'challenge'
  teach_id: string
  name: string
  examples: Stroke[][]
  friendTime?: number
}
export const properName = (word: string) => /^\p{Lu}/u.test(word)
export const pluralWord = (word: string) =>
  !properName(word) && /s$/i.test(word) && !/(?:ss|us|is)$/i.test(word)
export const sentenceStart = (value: string) =>
  value.charAt(0).toLocaleUpperCase('en-US') + value.slice(1)
export function article(word: string) {
  if (properName(word) || pluralWord(word)) return ''
  return /^(hour|honest|heir)/i.test(word) ||
    (/^[aeiou]/i.test(word) && !/^(uni|use|eu|one)/i.test(word))
    ? 'an'
    : 'a'
}
export const named = (name: string) =>
  [article(name), name].filter(Boolean).join(' ')
export function guessSpeech(label: string, won = false) {
  const plural = pluralWord(label)
  return won
    ? `I know! ${plural ? "They're" : "It's"} ${named(label)}!`
    : `${plural ? 'Are they' : 'Is it'} ${named(label)}?`
}
export const reveal = (label: string) =>
  `${pluralWord(label) ? 'They’re' : 'It’s'} ${named(label)}.`
export const learning = (name: string) =>
  properName(name) ? `to recognize ${name}` : `what ${named(name)} is`
export const publicShareUrl = (id: string) =>
  `${PUBLIC_BASE}/s/${encodeURIComponent(id)}`
export const cardAddress = () => PUBLIC_BASE.replace(/^https?:\/\/(www\.)?/, '')
export const seconds = (ms = 0) => (ms / 1000).toFixed(1)
export function shareRound(s: PublicShare): PublicRound {
  return s.kind === 'teach' && s.test
    ? { ...s.test, word: s.name || s.test.word || '' }
    : {
        word: s.name || s.word || s.beat?.word || '',
        outcome: s.outcome || 'timeout',
        elapsed_ms: s.elapsed_ms || 0,
        trail: s.trail || [],
        strokes: s.strokes || [],
        cost_usd: s.cost_usd,
      }
}
export function shareCopy(s: PublicShare) {
  if (s.kind === 'daily')
    return (
      s.text ||
      `Jevoodle #${s.number || 1} · ${s.solved || 0}/5 · ${(s.score || 0).toLocaleString('en-US')}\n${s.grid || ''}\njevoodle.com/daily`
    )
  if (s.kind === 'duel')
    return `I scored ${(s.score || 0).toLocaleString('en-US')} in a Jevoodle friend challenge. Can you beat me? #Jevoodle`
  const r = shareRound(s),
    name = s.name || r.word,
    won = r.outcome === 'won',
    last = r.trail.at(-1),
    wrong = r.trail.filter((word) => word !== r.word).at(-1)
  let text: string
  if (s.kind === 'beat')
    text =
      s.verified && (s.beats || 0) >= 1
        ? `I beat Jev on ${s.beats} of 6 sketches at Jevoodle. Can you beat it?`
        : 'I took on Jev at Jevoodle. Can you beat it?'
  else if (s.kind === 'game')
    text = `Jev guessed ${(Array.isArray(s.rounds) ? s.rounds : []).filter((r) => r.outcome === 'won').length} of my ${Array.isArray(s.rounds) ? s.rounds.length : 0} doodles. Can you stump it?`
  else if (r.outcome === 'skipped' || r.outcome === 'voided')
    text = 'A page from my Jevoodle sketchbook. Can you stump Jev?'
  else if (s.kind === 'teach')
    text = won
      ? `I taught Jev ${learning(name)}! It learned from 3 of my drawings and guessed my next one in ${seconds(r.elapsed_ms)} seconds. Can you draw one it recognizes?`
      : `I tried to teach Jev ${learning(name)}${last ? `, and it still guessed ${named(last)}` : ', but it had no guess'}. Can you draw one it recognizes?`
  else if (s.kind === 'challenge')
    text = `Jev learned ${learning(name)} from a friend's 3 drawings, ${won ? `and guessed mine in ${seconds(r.elapsed_ms)} seconds. Can you?` : 'but mine stumped it. Can you draw one it gets?'}`
  else
    text = won
      ? `Jev guessed my ${r.word} in ${seconds(r.elapsed_ms)} seconds. Can you draw one faster?`
      : `My ${r.word} stumped Jev.${wrong ? ` It thought it was ${named(wrong)}.` : ''} Can you stump it too?`
  return `${text} #Jevoodle`
}
export function shareTitle(s: PublicShare) {
  if (s.kind === 'daily')
    return `Jevoodle #${s.number || 1} · ${s.solved || 0}/5 · ${(s.score || 0).toLocaleString('en-US')}`
  if (s.kind === 'duel')
    return `${s.name || 'A friend'} scored ${(s.score || 0).toLocaleString('en-US')} points`
  const r = shareRound(s),
    name = s.name || r.word
  if (s.kind === 'game')
    return `Jev guessed ${(Array.isArray(s.rounds) ? s.rounds : []).filter((r) => r.outcome === 'won').length} of ${Array.isArray(s.rounds) ? s.rounds.length : 0} doodles`
  if (s.kind === 'teach')
    return `I ${r.outcome === 'won' ? 'taught' : 'tried to teach'} Jev ${learning(name)}${r.outcome === 'won' ? '!' : '…'}`
  if (s.kind === 'challenge')
    return `Jev learned ${properName(name) ? `to recognize ${name}` : named(name)} from 3 drawings`
  if (s.kind === 'beat')
    return s.verified ? `Beat Jev on ${s.beats || 0} of 6` : 'Can you beat Jev?'
  return r.outcome === 'won'
    ? `Jev guessed this ${r.word} in ${seconds(r.elapsed_ms)} seconds`
    : r.outcome === 'skipped' || r.outcome === 'voided'
      ? 'A page from my Jevoodle sketchbook'
      : `This ${r.word} stumped Jev`
}
export function intents(text: string, url: string) {
  return {
    x: `https://x.com/intent/tweet?${new URLSearchParams({ text, url, via: X_VIA })}`,
    facebook: `https://www.facebook.com/sharer/sharer.php?${new URLSearchParams({ u: url })}`,
    whatsapp: `https://wa.me/?${new URLSearchParams({ text: videoCaption(text, url) })}`,
    linkedin: `https://www.linkedin.com/sharing/share-offsite/?${new URLSearchParams({ url })}`,
  }
}
export function videoPosts(
  text: string,
  url: string,
): Record<VideoSite, string> {
  const links = intents(text, url)
  return {
    x: links.x,
    facebook: 'https://www.facebook.com/',
    linkedin: 'https://www.linkedin.com/feed/',
    instagram: 'https://www.instagram.com/',
    tiktok: 'https://www.tiktok.com/upload',
    whatsapp: links.whatsapp,
  }
}
