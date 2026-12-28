import { useEffect, useEffectEvent, useState } from 'react'

interface Settled<T> {
  key: string
  attempt: number
  value: T
  error: Error | null
}

export function useAsyncRead<T>(read: () => Promise<T>, initial: T, key: string) {
  const [settled, setSettled] = useState<Settled<T> | null>(null)
  const [attempt, setAttempt] = useState(0)
  const runRead = useEffectEvent(read)
  const fail = useEffectEvent((cause: unknown) => {
    const error = cause instanceof Error ? cause : new Error(String(cause))
    const value = settled?.key === key ? settled.value : initial
    setSettled({ key, attempt, value, error })
  })

  useEffect(() => {
    let cancelled = false
    runRead()
      .then((value) => {
        if (!cancelled) setSettled({ key, attempt, value, error: null })
      })
      .catch((err: unknown) => {
        console.warn('[useAsyncRead] read failed', key, err)
        if (!cancelled) fail(err)
      })
    return () => {
      cancelled = true
    }
  }, [key, attempt])

  const [reload] = useState(() => () => setAttempt((current) => current + 1))
  const current = settled?.key === key ? settled : null
  return {
    value: current ? current.value : initial,
    loading: current?.attempt !== attempt,
    error: current?.error ?? null,
    reload,
  }
}
