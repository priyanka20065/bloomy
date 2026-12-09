import { useEffect, useState } from 'react'
import { partnerApi } from '../partner'
import { usePartnerUnlocked } from '../partnerLock'

/**
 * Unread partner messages for the Partner tile. 0 when not linked, signed out, locked or the request
 * fails. While the Partner area is locked nothing is asked and no count is shown.
 */
export function usePartnerUnread(enabled: boolean): number {
  const [unread, setUnread] = useState(0)
  const unlocked = usePartnerUnlocked()
  useEffect(() => {
    if (!enabled || !unlocked) {
      setUnread(0)
      return
    }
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
  }, [enabled, unlocked])
  return unread
}
