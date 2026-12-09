import { useCallback, useEffect, useRef, useState } from 'react'
import { addDays, parseISO, toISO, todayISO } from '../dates'
import { partnerApi, type PartnerState, type PartnerView } from '../partner'

const errorText = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback)

/** The partner link state (`GET /partner`). */
export function usePartnerState() {
  const [state, setState] = useState<PartnerState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const alive = useRef(true)
  const load = useCallback(async () => {
    setError(null)
    try {
      const s = await partnerApi.get()
      if (alive.current) setState(s)
    } catch (e) {
      if (alive.current) setError(errorText(e, 'Something went wrong'))
    }
  }, [])
  useEffect(() => {
    alive.current = true
    void load()
    return () => {
      alive.current = false
    }
  }, [load])
  return { state, setState, error, reload: load }
}

/** What the partner shares for today and the 6 days before (`GET /partner/view`). Skipped while `enabled` is false. */
export function usePartnerView(enabled: boolean) {
  const [today] = useState(todayISO)
  const [view, setView] = useState<PartnerView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const alive = useRef(true)
  const load = useCallback(async () => {
    try {
      const v = await partnerApi.view(toISO(addDays(parseISO(today), -6)), today)
      if (!alive.current) return
      setView(v)
      setError(null)
    } catch (e) {
      if (alive.current) setError(errorText(e, 'Something went wrong'))
    }
  }, [today])
  useEffect(() => {
    alive.current = true
    if (enabled) void load()
    return () => {
      alive.current = false
    }
  }, [enabled, load])
  return { today, view, error, reload: load }
}
