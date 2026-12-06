import { useCallback, useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { BunnyAvatar } from '../components/ui/BunnyAvatar'
import { parseProfile } from '../lib/profile'
import { useAuth } from '../lib/auth'
import { TAGLINE } from './AuthShell'

export const SPLASH_MS = 1600
/** True once the splash has been shown during this page load. */
let splashShown = false
export const hasShownSplash = () => splashShown

/** Where to go once the splash ends. `from` is the route the visitor originally asked for. */
export function splashDestination(token: string | null, profile: unknown, from: string | undefined): string {
  if (!token) return '/login'
  const target = from && !['/splash', '/login', '/register'].includes(from) ? from : '/'
  if (parseProfile(profile).onboardingCompleted !== true) return target.startsWith('/onboarding') ? target : '/onboarding'
  return target
}

const SPARKLES = [
  { c: '🌸', x: '8%', y: '14%', d: '0s', s: 'text-3xl' },
  { c: '✨', x: '82%', y: '10%', d: '0.8s', s: 'text-2xl' },
  { c: '🌷', x: '90%', y: '48%', d: '1.4s', s: 'text-3xl' },
  { c: '✨', x: '6%', y: '56%', d: '0.4s', s: 'text-xl' },
  { c: '🌼', x: '18%', y: '82%', d: '1.1s', s: 'text-3xl' },
  { c: '🌸', x: '76%', y: '84%', d: '0.2s', s: 'text-2xl' },
  { c: '✨', x: '50%', y: '6%', d: '1.7s', s: 'text-xl' },
]

export function Splash() {
  const { token, user } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const from = (location.state as { from?: string } | null)?.from
  const left = useRef(false)

  const leave = useCallback(() => {
    if (left.current) return
    left.current = true
    splashShown = true
    navigate(splashDestination(token, user?.profile, from), { replace: true })
  }, [navigate, token, user, from])

  useEffect(() => {
    const t = window.setTimeout(leave, SPLASH_MS)
    return () => window.clearTimeout(t)
  }, [leave])

  return (
    <div
      role="presentation"
      onClick={leave}
      className="relative flex min-h-screen cursor-pointer flex-col items-center justify-center overflow-hidden bg-gradient-to-br from-blush via-cream to-lavender px-margin text-center"
    >
      {SPARKLES.map((f, i) => (
        <span
          key={i}
          aria-hidden="true"
          className={`pointer-events-none absolute animate-bloom-float ${f.s}`}
          style={{ left: f.x, top: f.y, animationDelay: f.d }}
        >
          {f.c}
        </span>
      ))}
      <div className="relative z-10 flex flex-col items-center gap-space-md">
        <div className="animate-bloom-bob">
          <BunnyAvatar size="lg" halo />
        </div>
        <h1 className="font-display text-[44px] font-semibold leading-none text-on-surface lg:text-[56px]">Bloomly</h1>
        <p className="max-w-xs font-body-lg text-body-lg text-on-surface-variant">{TAGLINE}</p>
        <div
          role="progressbar"
          aria-label="Loading Bloomly"
          className="mt-space-md h-2 w-40 overflow-hidden rounded-full bg-surface-container-high"
        >
          <div className="h-full w-1/3 animate-bloom-load rounded-full bg-primary-container" />
        </div>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            leave()
          }}
          className="mt-space-sm rounded-full px-4 py-2 font-label-md text-label-md text-secondary hover:bg-white/50"
        >
          Skip
        </button>
      </div>
    </div>
  )
}
