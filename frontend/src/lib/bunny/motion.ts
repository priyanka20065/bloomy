import { useSyncExternalStore } from 'react'
import type { BunnyState } from './states'

/** Motion timings in milliseconds. Requirement ranges are noted per entry. */
export const MOTION = {
  breatheMs: 4000, // 3.1: within 3–5 s
  blinkMinMs: 3000, // 3.2: within 2–6 s
  blinkMaxMs: 5600,
  earCycleMs: 8000, // 3.3: one ear moves every 4 s (left at 3%, right at 53%)
  poseMs: 320, // 3.4: under 400 ms
  fadeMs: 240,
  jumpMs: 700,
  walkMs: 1200, // 3.7: walk-in under 1500 ms
  talkMs: 360,
} as const

/** Whole-millisecond blink period in [blinkMinMs, blinkMaxMs] for any rng output. */
export const blinkPeriodMs = (rng: () => number): number => {
  const raw = rng()
  // Non-finite output (NaN, ±Infinity) falls back to 0 so the result is never NaN.
  const r = Number.isFinite(raw) ? raw : 0
  return Math.min(
    MOTION.blinkMaxMs,
    Math.max(
      MOTION.blinkMinMs,
      Math.round(MOTION.blinkMinMs + r * (MOTION.blinkMaxMs - MOTION.blinkMinMs)),
    ),
  )
}

// ---------------------------------------------------------------------------
// Reduced motion (4.4)

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

const reducedMotionQuery = (): MediaQueryList | null => {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null
  return window.matchMedia(REDUCED_MOTION_QUERY) ?? null
}

const subscribeReducedMotion = (cb: () => void): (() => void) => {
  const mql = reducedMotionQuery()
  if (!mql) return () => {}
  if (typeof mql.addEventListener === 'function') {
    mql.addEventListener('change', cb)
    return () => mql.removeEventListener('change', cb)
  }
  // Older Safari only has the legacy listener API.
  mql.addListener(cb)
  return () => mql.removeListener(cb)
}

const getReducedMotion = (): boolean => reducedMotionQuery()?.matches === true

const getReducedMotionServer = (): boolean => false

/** True while the user asks for reduced motion; updates live on change. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, getReducedMotion, getReducedMotionServer)
}

// ---------------------------------------------------------------------------
// Document visibility (3.10)

const subscribeVisibility = (cb: () => void): (() => void) => {
  if (typeof document === 'undefined') return () => {}
  document.addEventListener('visibilitychange', cb)
  return () => document.removeEventListener('visibilitychange', cb)
}

const getVisible = (): boolean =>
  typeof document === 'undefined' || document.visibilityState !== 'hidden'

const getVisibleServer = (): boolean => true

/** False while the document is hidden, so idle motion can pause. */
export function useDocumentVisible(): boolean {
  return useSyncExternalStore(subscribeVisibility, getVisible, getVisibleServer)
}

// ---------------------------------------------------------------------------
// Tap reactions (7.6, 7.7)

export interface TapGate {
  /** True when `now` is at least `windowMs` after the last accepted activation (or is the first). */
  accept(now: number): boolean
}

/** Gate measured from the last accepted activation, so steady tapping still reacts every window. */
export function createTapGate(windowMs: number): TapGate {
  let last: number | null = null
  return {
    accept(now: number): boolean {
      if (last !== null && now - last < windowMs) return false
      last = now
      return true
    },
  }
}

export const TAP_STATES = ['happy', 'excited', 'curious', 'celebrating'] as const satisfies readonly BunnyState[]

export type TapState = (typeof TAP_STATES)[number]

/** One of the tap states for any rng output (clamped, so out-of-range values stay safe). */
export function pickTapState(rng: () => number): TapState {
  const r = rng()
  const i = Number.isFinite(r) ? Math.floor(r * TAP_STATES.length) : 0
  return TAP_STATES[Math.min(TAP_STATES.length - 1, Math.max(0, i))]
}
