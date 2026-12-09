import { useEffect, useState } from 'react'
import { partnerApi } from '../partner'

/** Unread partner messages for the Partner tile. 0 when not linked, signed out or the request fails. */
export function usePartnerUnread(enabled: boolean): number {
  const [unread, setUnread] = useState(0)
  useEffect(() => {
    if (!enabled) return
    let alive = true
    partnerApi
      .get()
      .then((s) => {
        if (alive && s.linked) setUnread(s.unread)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [enabled])
  return unread
}
