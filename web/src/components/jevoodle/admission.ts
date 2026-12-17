import {
  api,
  ApiError,
  type Game,
  type GameRequest,
  type GameWaiting,
} from './api'
export type WaitingState = GameWaiting & {
  mode: GameRequest['mode']
  reconnecting: boolean
}
function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted()
    const abort = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort)
      resolve()
    }, ms)
    signal.addEventListener('abort', abort, { once: true })
  })
}
// One immutable request for the entire admission attempt. Teach submission
// happens before this function, so it cannot be repeated by queue polling.
export async function awaitGame(
  body: GameRequest,
  signal: AbortSignal,
  onWaiting: (state: WaitingState) => void,
): Promise<Game> {
  const controller = new AbortController()
  const abort = () => controller.abort(signal.reason)
  signal.addEventListener('abort', abort, { once: true })
  if (signal.aborted) abort()
  let waiting: GameWaiting | undefined
  let failures = 0
  let failureTimer: ReturnType<typeof setTimeout> | undefined
  try {
    for (;;) {
      controller.signal.throwIfAborted()
      try {
        const reply = await api.game(body, controller.signal)
        controller.signal.throwIfAborted()
        if (!('busy' in reply)) return reply
        waiting = reply
        failures = 0
        clearTimeout(failureTimer)
        failureTimer = undefined
        onWaiting({ ...reply, mode: body.mode, reconnecting: false })
      } catch (error) {
        // HTTP errors keep the existing handling. Only transport failures
        // after a waiting reply retain the player's place and retry.
        if (controller.signal.aborted) throw controller.signal.reason
        if (!waiting || error instanceof ApiError) throw error
        failures++
        failureTimer ??= setTimeout(() => controller.abort(error), 30000)
        onWaiting({ ...waiting, mode: body.mode, reconnecting: failures >= 2 })
      }
      await pause(waiting!.retry_ms ?? 2000, controller.signal)
    }
  } finally {
    clearTimeout(failureTimer)
    signal.removeEventListener('abort', abort)
  }
}
