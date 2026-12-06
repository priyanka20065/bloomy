/**
 * RouteAnnouncer (Requirements 22.3, 22.4, 22.5). On every route change after the first render it moves focus
 * to the page h1 (or the main region), announces the Route_Title through an always-mounted polite live region,
 * and sets document.title. The first render only sets document.title.
 */
import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { headerFor } from '../../lib/nav'

const APP_NAME = 'Bloomly'
const MAX_FOCUS_RETRIES = 5

/** Route_Title for a path, from the header config; unknown routes fall back to "Bloomly". */
export function routeTitleFor(pathname: string): string {
  return headerFor(pathname).title || APP_NAME
}

/** "<Route_Title> – Bloomly", or plain "Bloomly" for Home and unknown routes. */
export function documentTitleFor(pathname: string): string {
  const title = routeTitleFor(pathname)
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
  const first = useRef(true)
  const [message, setMessage] = useState('')

  useEffect(() => {
    document.title = documentTitleFor(pathname)
    if (first.current) {
      first.current = false
      return
    }
    setMessage(routeTitleFor(pathname))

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
