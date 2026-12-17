import { ApiError } from './api'

export const jitter = (ms: number) => ms + Math.floor(Math.random() * 200)
export const delay = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms))
export function retryable(error: unknown) {
  if (!(error instanceof ApiError)) return true
  return (
    (error.status === 409 && error.body.error === 'look_inflight') ||
    (error.status === 429 && error.body.error === 'rate_limited') ||
    error.status === 408 ||
    error.status >= 500
  )
}
export function failureText(error: unknown) {
  if (error instanceof ApiError && error.body.error === 'teach_not_found')
    return 'This taught word is no longer available.'
  return retryable(error)
    ? 'Jev’s connection stumbled. Your drawing is still here.'
    : 'This round cannot continue. Your drawing is still here.'
}
export async function retry<T>(
  operation: () => Promise<T>,
  active = () => true,
) {
  for (let attempt = 0; ; attempt++) {
    if (!active()) throw new Error('Cancelled')
    try {
      return await operation()
    } catch (error) {
      if (!retryable(error) || attempt >= 2 || !active()) throw error
      await delay(jitter(350 * 2 ** attempt))
    }
  }
}
// Saves hold priority throughout automatic retries. Twin polling yields to them.
let finishing = 0
export async function saveFirst<T>(operation: () => Promise<T>) {
  finishing++
  try {
    return await operation()
  } finally {
    finishing--
  }
}
export const roundIsFinishing = () => finishing > 0
export function dollars(value: number) {
  return value < 0.0001 ? 'under $0.0001' : `$${value.toFixed(4)}`
}
