/**
 * Bunny_Announcer: one polite live region that speaks Reactions (Req 11.3–11.5).
 *
 * Only a change of `reactionId` to a non-zero id is a candidate, so ambient changes,
 * idle motion and locomotion never reach the region. `createAnnounceThrottle` lets
 * through at most one announcement per window and keeps only the latest pending one.
 */
import { useEffect, useRef, useState } from 'react'
import { useOptionalProfile } from '../../lib/auth'
import { useBunnyBus } from '../../lib/bunny/reactionBus'
import { STATE_DESCRIPTION, type BunnyState } from '../../lib/bunny/states'
import { DEFAULT_BUNNY_NAME } from '../../lib/profile'

export const ANNOUNCE_WINDOW_MS = 2000
/**
 * Delay between clearing the region and setting the new text, about one frame. A timer is
 * used because `components/bunny` must not call the animation-frame API (Req 3.8 check).
 */
export const ANNOUNCE_NEXT_FRAME_MS = 16

export interface AnnounceCandidate {
  /** Reaction id from the bus snapshot. 0 (ambient) is never announced. */
  id: number
  text: string
}

/** setTimeout-compatible scheduler, injectable for tests. */
export interface AnnounceScheduler {
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

export interface AnnounceThrottleOptions {
  /** Called for each announcement that passes the throttle. */
  announce: (candidate: AnnounceCandidate) => void
  /** Whether the reaction with this id is still the current one. Checked before a deferred announcement. */
  isCurrent: (id: number) => boolean
  scheduler?: AnnounceScheduler
}

export interface AnnounceThrottle {
  /** Offers a started reaction. Announces now, or keeps it as the only pending candidate. */
  offer(candidate: AnnounceCandidate): void
  /** Cancels any pending announcement. Later offers are ignored. */
  dispose(): void
}

const timerScheduler: AnnounceScheduler = {
  // Resolve the globals at call time so fake timers installed later still apply.
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

/**
 * At most one announcement per `windowMs` (11.4), at most one per reaction (11.3), none for
 * id 0 (11.5). A candidate that arrives inside the window replaces any earlier pending one and
 * is announced when the window ends, only if `isCurrent(id)` still holds; otherwise it is dropped.
 */
export function createAnnounceThrottle(
  windowMs: number,
  clock: () => number,
  { announce, isCurrent, scheduler = timerScheduler }: AnnounceThrottleOptions,
): AnnounceThrottle {
  let lastAt = Number.NEGATIVE_INFINITY
  // Every id announced so far. A held reaction that resurfaces after a timed one ends must not
  // be spoken a second time (11.3).
  const announced = new Set<number>()
  let pending: AnnounceCandidate | null = null
  let timer: unknown = null
  let disposed = false

  const emit = (c: AnnounceCandidate, now: number) => {
    lastAt = now
    announced.add(c.id)
    announce(c)
  }

  const cancelTimer = () => {
    if (timer !== null) scheduler.clearTimeout(timer)
    timer = null
  }

  const schedule = (now: number) => {
    cancelTimer()
    timer = scheduler.setTimeout(flush, Math.max(0, lastAt + windowMs - now))
  }

  function flush() {
    timer = null
    if (disposed || !pending) return
    const now = clock()
    // A clock that lags the scheduler must not let an announcement through early.
    if (now - lastAt < windowMs) {
      schedule(now)
      return
    }
    const c = pending
    pending = null
    if (!announced.has(c.id) && isCurrent(c.id)) emit(c, now)
  }

  return {
    offer(candidate) {
      if (disposed || candidate.id === 0 || announced.has(candidate.id)) return
      const now = clock()
      if (now - lastAt >= windowMs) {
        pending = null
        cancelTimer()
        emit(candidate, now)
        return
      }
      pending = candidate
      if (timer === null) schedule(now)
    },
    dispose() {
      disposed = true
      pending = null
      cancelTimer()
    },
  }
}

/** "Bloom the bunny is drinking water." plus " <line>" when the reaction has one. */
export function announcementText(name: string, state: BunnyState, line: string | null): string {
  const base = `${name.trim() || DEFAULT_BUNNY_NAME} the bunny is ${STATE_DESCRIPTION[state]}.`
  return line ? `${base} ${line}` : base
}

export interface BunnyAnnouncerProps {
  /** Bunny name. Defaults to the profile's `bunnyName`, then "Bloom". */
  name?: string
}

export function BunnyAnnouncer({ name }: BunnyAnnouncerProps) {
  const bus = useBunnyBus()
  const profile = useOptionalProfile()
  const shownName = name?.trim() || profile.bunnyName?.trim() || DEFAULT_BUNNY_NAME
  const nameRef = useRef(shownName)
  const [text, setText] = useState('')

  useEffect(() => {
    nameRef.current = shownName
  }, [shownName])

  useEffect(() => {
    let frame: ReturnType<typeof setTimeout> | undefined
    const throttle = createAnnounceThrottle(ANNOUNCE_WINDOW_MS, () => Date.now(), {
      isCurrent: (id) => bus.getSnapshot().reactionId === id,
      announce: (c) => {
        // Clear first, then set on the next frame, so a repeated message is spoken again.
        clearTimeout(frame)
        setText('')
        frame = setTimeout(() => setText(c.text), ANNOUNCE_NEXT_FRAME_MS)
      },
    })
    let lastId = bus.getSnapshot().reactionId
    const unsubscribe = bus.subscribe(() => {
      const s = bus.getSnapshot()
      if (s.reactionId === lastId) return
      lastId = s.reactionId
      if (s.reactionId !== 0) {
        throttle.offer({ id: s.reactionId, text: announcementText(nameRef.current, s.state, s.line) })
      }
    })
    return () => {
      unsubscribe()
      throttle.dispose()
      clearTimeout(frame)
    }
  }, [bus])

  return (
    <div aria-live="polite" aria-atomic="true" className="sr-only">
      {text}
    </div>
  )
}
