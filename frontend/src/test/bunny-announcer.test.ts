import { act, render } from '@testing-library/react'
import fc from 'fast-check'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ANNOUNCE_NEXT_FRAME_MS,
  ANNOUNCE_WINDOW_MS,
  BunnyAnnouncer,
  createAnnounceThrottle,
  type AnnounceCandidate,
  type AnnounceScheduler,
} from '../components/bunny/BunnyAnnouncer'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'

const W = ANNOUNCE_WINDOW_MS

/** Deterministic clock + scheduler. `advance` runs due timers in time order, moving the clock to each one. */
function fakeTime() {
  let now = 0
  let seq = 0
  const timers = new Map<number, { at: number; fn: () => void }>()
  const scheduler: AnnounceScheduler = {
    setTimeout(fn, ms) {
      const handle = ++seq
      timers.set(handle, { at: now + ms, fn })
      return handle
    },
    clearTimeout(handle) {
      timers.delete(handle as number)
    },
  }
  const advance = (ms: number) => {
    const target = now + ms
    for (;;) {
      let next: [number, { at: number; fn: () => void }] | null = null
      for (const entry of timers) {
        if (entry[1].at > target) continue
        if (!next || entry[1].at < next[1].at || (entry[1].at === next[1].at && entry[0] < next[0])) next = entry
      }
      if (!next) break
      timers.delete(next[0])
      now = next[1].at
      next[1].fn()
    }
    now = target
  }
  return { clock: () => now, scheduler, advance }
}

interface Announced {
  id: number
  at: number
  /** Whether the reaction was current when it was announced. */
  wasCurrent: boolean
}

function harness() {
  const time = fakeTime()
  let current = 0
  const out: Announced[] = []
  const throttle = createAnnounceThrottle(W, time.clock, {
    announce: (c: AnnounceCandidate) => out.push({ id: c.id, at: time.clock(), wasCurrent: current === c.id }),
    isCurrent: (id) => current === id,
    scheduler: time.scheduler,
  })
  return {
    out,
    advance: time.advance,
    setCurrent: (id: number) => {
      current = id
    },
    /** A reaction starts: it becomes current and is offered. */
    start: (id: number) => {
      current = id
      throttle.offer({ id, text: `reaction ${id}` })
    },
    throttle,
  }
}

describe('Bunny_Announcer throttle examples', () => {
  it('three reactions 500 ms apart give one immediate and one deferred announcement of the latest', () => {
    const h = harness()
    h.start(1)
    expect(h.out).toEqual([{ id: 1, at: 0, wasCurrent: true }])

    h.advance(500)
    h.start(2)
    h.advance(500)
    h.start(3)
    expect(h.out).toHaveLength(1)

    h.advance(999)
    expect(h.out).toHaveLength(1)
    h.advance(1)
    expect(h.out).toEqual([
      { id: 1, at: 0, wasCurrent: true },
      { id: 3, at: 2000, wasCurrent: true },
    ])

    // Nothing else is left to announce; reaction 2 is never spoken.
    h.advance(10 * W)
    expect(h.out.map((a) => a.id)).toEqual([1, 3])
  })

  it('drops the deferred reaction when it is no longer current at the end of the window', () => {
    const h = harness()
    h.start(1)
    h.advance(500)
    h.start(2)
    h.advance(500)
    h.setCurrent(0) // reaction 2 ended, back to ambient
    h.advance(10 * W)
    expect(h.out.map((a) => a.id)).toEqual([1])
  })
})

// ---------------------------------------------------------------------------
// Property 10: compare the throttle with a small reference model.
// ---------------------------------------------------------------------------

type Step =
  | { kind: 'offer'; gap: number; id: number }
  /** A reaction ended, an ambient change (id 0) or an older hold resurfaced: currency changes, nothing is offered. */
  | { kind: 'current'; gap: number; id: number }

function modelAnnouncements(steps: Step[]): Array<{ id: number; at: number }> {
  let now = 0
  let lastAt = Number.NEGATIVE_INFINITY
  let current = 0
  let pending: number | null = null
  const announced = new Set<number>()
  const out: Array<{ id: number; at: number }> = []
  const emit = (id: number, at: number) => {
    lastAt = at
    announced.add(id)
    out.push({ id, at })
  }
  // The window ends inside (previous step, this step], so currency is the value from before this step.
  const flushIfDue = () => {
    if (pending === null || now < lastAt + W) return
    const id = pending
    pending = null
    if (!announced.has(id) && current === id) emit(id, lastAt + W)
  }
  for (const s of steps) {
    now += s.gap
    flushIfDue()
    current = s.id
    if (s.kind !== 'offer' || s.id === 0 || announced.has(s.id)) continue
    if (now - lastAt >= W) {
      pending = null
      emit(s.id, now)
    } else {
      pending = s.id
    }
  }
  now += W
  flushIfDue()
  return out
}

const gapArb = fc.oneof(
  { arbitrary: fc.integer({ min: 0, max: 2500 }), weight: 4 },
  { arbitrary: fc.constantFrom(0, 1, 1999, 2000, 2001), weight: 2 },
  { arbitrary: fc.integer({ min: 0, max: 8000 }), weight: 1 },
)
// Small id range so repeats (a held reaction resurfacing) and id 0 (ambient) occur often.
const idArb = fc.integer({ min: 0, max: 8 })
const stepArb: fc.Arbitrary<Step> = fc.oneof(
  { arbitrary: fc.record({ kind: fc.constant('offer' as const), gap: gapArb, id: idArb }), weight: 3 },
  { arbitrary: fc.record({ kind: fc.constant('current' as const), gap: gapArb, id: idArb }), weight: 1 },
)

describe('Property 10: Announcer throttle', () => {
  // Feature: bunny-character, Property 10: Announcer throttle
  // **Validates: Requirements 11.3, 11.4, 11.5**
  it('matches the reference model and keeps the throttle invariants', () => {
    fc.assert(
      fc.property(fc.array(stepArb, { maxLength: 40 }), (steps) => {
        const h = harness()
        // Latest offered candidate since the previous announcement, for the deferred check.
        const offeredAt: Array<{ id: number; at: number }> = []
        let now = 0
        for (const s of steps) {
          h.advance(s.gap)
          now += s.gap
          if (s.kind === 'offer') {
            h.start(s.id)
            offeredAt.push({ id: s.id, at: now })
          } else {
            h.setCurrent(s.id)
          }
        }
        h.advance(W)

        expect(h.out.map(({ id, at }) => ({ id, at }))).toEqual(modelAnnouncements(steps))

        const ids = h.out.map((a) => a.id)
        expect(ids).not.toContain(0)
        expect(new Set(ids).size).toBe(ids.length)
        h.out.forEach((a, i) => {
          expect(a.wasCurrent).toBe(true)
          if (i > 0) expect(a.at - h.out[i - 1].at).toBeGreaterThanOrEqual(W)
          // A deferred announcement is the latest non-zero, not-yet-announced offer before it.
          const immediate = offeredAt.some((o) => o.id === a.id && o.at === a.at)
          if (!immediate) {
            const earlier = new Set(ids.slice(0, i))
            const candidates = offeredAt.filter((o) => o.at < a.at && o.id !== 0 && !earlier.has(o.id))
            expect(candidates[candidates.length - 1]?.id).toBe(a.id)
          }
        })
      }),
      { numRuns: 200 },
    )
  })
})

// ---------------------------------------------------------------------------
// Component: BunnyAnnouncer wired to a bus.
// ---------------------------------------------------------------------------

describe('BunnyAnnouncer component', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  const mount = () => {
    const bus = createReactionBus()
    const { container } = render(createElement(BunnyBusProvider, { bus }, createElement(BunnyAnnouncer)))
    const region = container.querySelector('[aria-live]') as HTMLElement
    return { bus, region }
  }

  it('is a polite, atomic live region', () => {
    const { region } = mount()
    expect(region).toHaveAttribute('aria-live', 'polite')
    expect(region).toHaveAttribute('aria-atomic', 'true')
    expect(region).toHaveTextContent('')
  })

  it('announces a started reaction on the next frame, and ambient changes add no text', () => {
    const { bus, region } = mount()

    act(() => {
      bus.setAmbient('sleepy')
      bus.setAmbient('periodSupport')
    })
    act(() => {
      vi.advanceTimersByTime(5 * W)
    })
    expect(region.textContent).toBe('')

    act(() => {
      bus.react('drinking', { line: 'Glug!' })
    })
    expect(region.textContent).toBe('')
    act(() => {
      vi.advanceTimersByTime(ANNOUNCE_NEXT_FRAME_MS)
    })
    expect(region.textContent).toBe('Bloom the bunny is drinking water. Glug!')
  })
})
