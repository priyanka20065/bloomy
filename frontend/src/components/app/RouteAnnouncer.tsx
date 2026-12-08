/**
 * RouteAnnouncer (Requirements 22.3, 22.4, 22.5). On every route change after the first render it moves focus
 * to the page h1 (or the main region), announces the Route_Title through an always-mounted polite live region,
 * and sets document.title. The first render only sets document.title.
 */
import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { headerFor } from '../../lib/nav'
import type { ConditionId } from '../../lib/conditions'
import { useChosenConditions } from '../../lib/hooks/useChosenConditions'
import { useCycleFeatures } from '../../lib/hooks/useCycleFeatures'

const APP_NAME = 'Bloomly'
const MAX_FOCUS_RETRIES = 5

/** Route_Title for a path, from the header config; unknown routes fall back to "Bloomly". */
export function routeTitleFor(pathname: string, chosen?: readonly ConditionId[], cycleEnabled = true): string {
  return headerFor(pathname, chosen, cycleEnabled).title || APP_NAME
}

/** "<Route_Title> – Bloomly", or plain "Bloomly" for Home and unknown routes. */
export function documentTitleFor(pathname: string, chosen?: readonly ConditionId[], cycleEnabled = true): string {
  const title = routeTitleFor(pathname, chosen, cycleEnabled)
  return title === APP_NAME || pathname === '/' ? APP_NAME : `${title} \u2013 ${APP_NAME}`
}

function focusTarget(): HTMLElement | null {
  const h1 = document.querySelector<HTMLElement>('main h1') ?? document.querySelector<HTMLElement>('h1')
  const target = h1 ?? document.getElementById('main') ?? document.querySelector<HTMLElement>('main')
  if (!target) return null
  if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1')
  return target
}

export function RouteAnnouncer() {
  const { pathname } = useLocation()
  const chosen = useChosenConditions()
  const cycleEnabled = useCycleFeatures()
  const chosenRef = useRef(chosen)
  chosenRef.current = chosen
  const cycleRef = useRef(cycleEnabled)
  cycleRef.current = cycleEnabled
  const first = useRef(true)
  const [message, setMessage] = useState('')

  // The title also follows the chosen conditions, so a hub the user did not choose never shows its name.
  useEffect(() => {
    document.title = documentTitleFor(pathname, chosen, cycleEnabled)
  }, [pathname, chosen, cycleEnabled])

  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    setMessage(routeTitleFor(pathname, chosenRef.current, cycleRef.current))

    let frame = 0
    let tries = 0
    const attempt = () => {
      const h1 = document.querySelector('main h1') ?? document.querySelector('h1')
      if (h1 || tries >= MAX_FOCUS_RETRIES) {
        focusTarget()?.focus({ preventScroll: false })
        return
      }
      tries += 1
      frame = requestAnimationFrame(attempt)
    }
    attempt()
    return () => cancelAnimationFrame(frame)
  }, [pathname])

  return (
    <div role="status" aria-live="polite" className="sr-only">
      {message}
    </div>
  )
}
