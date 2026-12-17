import { useEffect, useRef, useState } from 'react'

// Count visible time only. Revealing the word starts the server clock, so the
// final callback must never run while the page is hidden.
export function useRoundCountdown(onDone: () => void) {
  const [count, setCount] = useState(3)
  const callback = useRef(onDone)
  callback.current = onDone
  useEffect(() => {
    let number = 3,
      remaining = 1000,
      since = 0,
      done = false
    let timer: ReturnType<typeof setTimeout> | undefined
    function pause() {
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
        remaining = Math.max(0, remaining - (performance.now() - since))
      }
    }
    function resume() {
      if (done || document.hidden || timer !== undefined) return
      since = performance.now()
      timer = setTimeout(() => {
        timer = undefined
        if (document.hidden) {
          remaining = 0
          return
        }
        number--
        setCount(number)
        if (!number) {
          done = true
          callback.current()
          return
        }
        remaining = 1000
        resume()
      }, remaining)
    }
    function visibility() {
      if (document.hidden) pause()
      else resume()
    }
    setCount(3)
    document.addEventListener('visibilitychange', visibility)
    resume()
    return () => {
      done = true
      pause()
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [])
  return count
}
