import fc from 'fast-check'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_REACTION_MS, createReactionBus, type BunnySnapshot, type ReactionBus } from '../lib/bunny/reactionBus'
import { BUNNY_STATES, type BunnyState } from '../lib/bunny/states'

describe('Reaction_Bus state rules', () => {
  let bus: ReactionBus

  beforeEach(() => {
    vi.useFakeTimers()
    bus = createReactionBus()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('ends a timed reaction without a duration after 2500 ms and falls back to ambient', () => {
    expect(DEFAULT_REACTION_MS).toBe(2500)
    bus.setAmbient('sleepy')
    const id = bus.react('excited', { line: 'Yay!' })
    expect(id).toBeGreaterThan(0)
    expect(bus.getSnapshot()).toMatchObject({ state: 'excited', source: 'timed', line: 'Yay!', reactionId: id })

    vi.advanceTimersByTime(2499)
    expect(bus.getSnapshot().state).toBe('excited')

    vi.advanceTimersByTime(1)
    expect(bus.getSnapshot()).toMatchObject({ state: 'sleepy', source: 'ambient', line: null, reactionId: 0 })
  })

  it('replaces the active timed reaction with a new one', () => {
    bus.react('drinking', { durationMs: 2000 })
    vi.advanceTimersByTime(1000)
    const id = bus.react('eating', { durationMs: 2000 })
    expect(bus.getSnapshot()).toMatchObject({ state: 'eating', source: 'timed', reactionId: id })

    // The first reaction's timer must not end the replacement early.
    vi.advanceTimersByTime(1500)
    expect(bus.getSnapshot().state).toBe('eating')

    vi.advanceTimersByTime(500)
    expect(bus.getSnapshot()).toMatchObject({ state: 'happy', source: 'ambient' })
  })

  it('hold Thinking, timed Talking, then release returns to ambient after Talking ends', () => {
    const release = bus.hold('thinking')
    expect(bus.getSnapshot()).toMatchObject({ state: 'thinking', source: 'held' })

    bus.react('talking', { line: 'Here is a thought.' })
    expect(bus.getSnapshot()).toMatchObject({ state: 'talking', source: 'timed' })

    release()
    // The newer timed reaction keeps showing.
    expect(bus.getSnapshot()).toMatchObject({ state: 'talking', source: 'timed', line: 'Here is a thought.' })

    vi.advanceTimersByTime(DEFAULT_REACTION_MS)
    expect(bus.getSnapshot()).toMatchObject({ state: 'happy', source: 'ambient', line: null })
  })

  it('returns to a still-active hold when a timed reaction ends', () => {
    const release = bus.hold('thinking')
    bus.react('talking')
    vi.advanceTimersByTime(DEFAULT_REACTION_MS)
    expect(bus.getSnapshot()).toMatchObject({ state: 'thinking', source: 'held' })
    release()
    expect(bus.getSnapshot()).toMatchObject({ state: 'happy', source: 'ambient' })
  })

  it('treats release as idempotent', () => {
    const releaseOld = bus.hold('thinking')
    const releaseNew = bus.hold('curious')
    releaseNew()
    expect(bus.getSnapshot().state).toBe('thinking')

    const listener = vi.fn()
    bus.subscribe(listener)
    const before = bus.getSnapshot()
    releaseNew()
    releaseNew()
    expect(bus.getSnapshot()).toBe(before)
    expect(listener).not.toHaveBeenCalled()

    releaseOld()
    releaseOld()
    expect(bus.getSnapshot()).toMatchObject({ state: 'happy', source: 'ambient' })
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('falls back to the older unreleased hold when overlapping holds are released', () => {
    const releaseA = bus.hold('thinking', { line: 'Hmm…' })
    const releaseB = bus.hold('periodSupport')
    const releaseC = bus.hold('curious')
    expect(bus.getSnapshot().state).toBe('curious')

    // Releasing an older hold keeps the newer one showing.
    releaseB()
    expect(bus.getSnapshot()).toMatchObject({ state: 'curious', source: 'held' })

    releaseC()
    expect(bus.getSnapshot()).toMatchObject({ state: 'thinking', source: 'held', line: 'Hmm…' })

    releaseA()
    expect(bus.getSnapshot()).toMatchObject({ state: 'happy', source: 'ambient' })
  })

  it('ignores invalid states without changing the snapshot or notifying', () => {
    bus.react('excited')
    const before = bus.getSnapshot()
    const listener = vi.fn()
    bus.subscribe(listener)

    for (const bad of ['angry', '', 'Happy', 42, null, undefined, {}, ['happy']]) {
      expect(bus.react(bad)).toBe(0)
      const release = bus.hold(bad)
      release()
      bus.setAmbient(bad)
    }

    expect(bus.getSnapshot()).toBe(before)
    expect(listener).not.toHaveBeenCalled()

    // The invalid calls did not disturb the active reaction's schedule.
    vi.advanceTimersByTime(DEFAULT_REACTION_MS)
    expect(bus.getSnapshot()).toMatchObject({ state: 'happy', source: 'ambient' })
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('lets a reaction with no subscribers expire without error', () => {
    expect(() => {
      bus.react('celebrating', { durationMs: 3000 })
      vi.advanceTimersByTime(3000)
    }).not.toThrow()
    expect(bus.getSnapshot()).toMatchObject({ state: 'happy', source: 'ambient' })
    expect(vi.getTimerCount()).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// Property 1: a pure reference model of the bus, compared after every command.
// ---------------------------------------------------------------------------

type Cmd =
  | { kind: 'react'; state: unknown; durationMs: unknown; line: unknown }
  | { kind: 'hold'; state: unknown; line: unknown }
  | { kind: 'release'; pick: number }
  | { kind: 'ambient'; state: unknown }
  | { kind: 'advance'; ms: number }

interface ModelEntry {
  /** The id the bus reported for this reaction. */
  busId: number
  state: BunnyState
  line: string | null
}

interface Model {
  now: number
  timed: (ModelEntry & { expiresAt: number }) | null
  /** Unreleased holds, oldest first. */
  held: ModelEntry[]
  ambient: BunnyState
}

type Expected = Pick<BunnySnapshot, 'state' | 'source' | 'line' | 'reactionId' | 'ambient'>

const MODEL_STATES = new Set<unknown>(BUNNY_STATES)

function modelLine(line: unknown): string | null {
  if (typeof line !== 'string') return null
  const t = line.trim()
  if (t === '') return null
  return t.length > 120 ? t.slice(0, 119) + '…' : t
}

function modelDuration(ms: unknown): number {
  if (typeof ms === 'number' && Number.isFinite(ms) && ms > 0) return Math.min(60000, Math.max(100, ms))
  return 2500
}

function expectedOf(m: Model): Expected {
  if (m.timed) {
    return { state: m.timed.state, source: 'timed', line: m.timed.line, reactionId: m.timed.busId, ambient: m.ambient }
  }
  const top = m.held[m.held.length - 1]
  if (top) return { state: top.state, source: 'held', line: top.line, reactionId: top.busId, ambient: m.ambient }
  return { state: m.ambient, source: 'ambient', line: null, reactionId: 0, ambient: m.ambient }
}

const sameExpected = (a: Expected, b: Expected) =>
  a.state === b.state &&
  a.source === b.source &&
  a.line === b.line &&
  a.reactionId === b.reactionId &&
  a.ambient === b.ambient

const validStateArb = fc.constantFrom<unknown>(...BUNNY_STATES)
const invalidStateArb = fc.constantFrom<unknown>('angry', '', 'Happy', ' happy', 'periodsupport', 42, true, null, undefined, {}, [
  'happy',
])
const stateArb = fc.oneof({ arbitrary: validStateArb, weight: 4 }, { arbitrary: invalidStateArb, weight: 1 })

const durationArb = fc.oneof(
  { arbitrary: fc.constant<unknown>(undefined), weight: 3 },
  { arbitrary: fc.integer({ min: 1, max: 70000 }), weight: 3 },
  { arbitrary: fc.constantFrom<unknown>(0, -5, NaN, Infinity, -Infinity, 0.5, 99, 100, 60000, 60001, '500'), weight: 2 },
)

const lineArb = fc.oneof(
  { arbitrary: fc.constant<unknown>(undefined), weight: 3 },
  { arbitrary: fc.string({ maxLength: 12 }), weight: 2 },
  { arbitrary: fc.constantFrom<unknown>('', '   ', '  Hi there  ', 7), weight: 1 },
  { arbitrary: fc.string({ minLength: 115, maxLength: 130 }), weight: 1 },
)

const cmdArb: fc.Arbitrary<Cmd> = fc.oneof(
  { arbitrary: fc.record({ kind: fc.constant('react' as const), state: stateArb, durationMs: durationArb, line: lineArb }), weight: 4 },
  { arbitrary: fc.record({ kind: fc.constant('hold' as const), state: stateArb, line: lineArb }), weight: 3 },
  { arbitrary: fc.record({ kind: fc.constant('release' as const), pick: fc.nat() }), weight: 3 },
  { arbitrary: fc.record({ kind: fc.constant('ambient' as const), state: stateArb }), weight: 2 },
  {
    arbitrary: fc.record({
      kind: fc.constant('advance' as const),
      ms: fc.oneof(fc.integer({ min: 0, max: 3000 }), fc.constantFrom(99, 100, 2499, 2500, 60000), fc.integer({ min: 0, max: 70000 })),
    }),
    weight: 4,
  },
)

describe('Property 1: Reaction_Bus matches the reference model', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  // Feature: bunny-character, Property 1: Reaction_Bus matches the reference model
  // **Validates: Requirements 5.6, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.8, 6.9**
  it('keeps the snapshot equal to the model and notifies only on visible changes', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 3 }), fc.array(cmdArb, { maxLength: 50 }), (subscriberCount, cmds) => {
        vi.clearAllTimers()
        const bus = createReactionBus()
        const model: Model = { now: 0, timed: null, held: [], ambient: 'happy' }
        const calls = Array.from({ length: subscriberCount }, () => 0)
        calls.forEach((_, i) => bus.subscribe(() => calls[i]++))

        // Every handle returned by hold(); `entry` is null for ignored (invalid) holds.
        const handles: Array<{ release: () => void; entry: ModelEntry | null; released: boolean }> = []
        const seenIds = new Set<number>()
        const acceptId = (id: number) => {
          expect(id).toBeGreaterThan(0)
          expect(seenIds.has(id)).toBe(false)
          seenIds.add(id)
        }

        expect(bus.getSnapshot()).toMatchObject(expectedOf(model))

        for (const cmd of cmds) {
          const prevExpected = expectedOf(model)
          const prevSnapshot = bus.getSnapshot()
          const prevCalls = [...calls]

          switch (cmd.kind) {
            case 'react': {
              const opts =
                cmd.durationMs === undefined && cmd.line === undefined
                  ? undefined
                  : ({ durationMs: cmd.durationMs, line: cmd.line } as { durationMs?: number; line?: string })
              const id = bus.react(cmd.state, opts)
              if (MODEL_STATES.has(cmd.state)) {
                acceptId(id)
                model.timed = {
                  busId: id,
                  state: cmd.state as BunnyState,
                  line: modelLine(cmd.line),
                  expiresAt: model.now + modelDuration(cmd.durationMs),
                }
              } else {
                expect(id).toBe(0)
              }
              break
            }
            case 'hold': {
              const release = bus.hold(cmd.state, cmd.line === undefined ? undefined : { line: cmd.line as string })
              expect(typeof release).toBe('function')
              if (MODEL_STATES.has(cmd.state)) {
                // A new hold is the newest reaction, so the bus must now report its id.
                const id = bus.getSnapshot().reactionId
                acceptId(id)
                const entry: ModelEntry = { busId: id, state: cmd.state as BunnyState, line: modelLine(cmd.line) }
                model.timed = null
                model.held.push(entry)
                handles.push({ release, entry, released: false })
              } else {
                handles.push({ release, entry: null, released: false })
              }
              break
            }
            case 'release': {
              if (handles.length === 0) continue
              const h = handles[cmd.pick % handles.length]
              h.release()
              if (!h.released && h.entry) model.held = model.held.filter((e) => e !== h.entry)
              h.released = true
              break
            }
            case 'ambient': {
              bus.setAmbient(cmd.state)
              if (MODEL_STATES.has(cmd.state)) model.ambient = cmd.state as BunnyState
              break
            }
            case 'advance': {
              vi.advanceTimersByTime(cmd.ms)
              model.now += cmd.ms
              if (model.timed && model.now >= model.timed.expiresAt) model.timed = null
              break
            }
          }

          const expected = expectedOf(model)
          const snap = bus.getSnapshot()
          expect({
            state: snap.state,
            source: snap.source,
            line: snap.line,
            reactionId: snap.reactionId,
            ambient: snap.ambient,
          }).toEqual(expected)
          // Ambient has id 0, every active reaction a non-zero id.
          expect(snap.reactionId !== 0).toBe(expected.source !== 'ambient')

          const changed = !sameExpected(prevExpected, expected)
          calls.forEach((n, i) => expect(n - prevCalls[i]).toBe(changed ? 1 : 0))
          if (!changed) expect(snap).toBe(prevSnapshot)

          // Only the active timed reaction owns a timer; nothing leaks when it ends (6.8).
          expect(vi.getTimerCount()).toBe(model.timed ? 1 : 0)
        }
      }),
      { numRuns: 200 },
    )
  })
})
