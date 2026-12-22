import { useEffect, useState } from 'react'

const RETRY_MS = 3000 // a service can still be starting

// Asks until the answer is good. undefined: no answer yet.
export function useRetry<T>(ask: () => Promise<T>, good: (value: T) => boolean) {
  const [value, setValue] = useState<T>()
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    let left = false
    const load = async () => {
      const v = await ask()
      if (left) return
      setValue(v)
      if (!good(v)) timer = setTimeout(load, RETRY_MS)
    }
    void load()
    return () => ((left = true), clearTimeout(timer))
  }, [])
  return value
}
