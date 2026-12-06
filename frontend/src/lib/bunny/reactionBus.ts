import { createContext, createElement, useContext, useSyncExternalStore, type ReactNode } from 'react'
import { isBunnyState, type BunnyState } from './states'

export interface ReactionOptions {
  durationMs?: number
  line?: string
}

export interface BunnySnapshot {
  /** What every mounted character shows. */
  state: BunnyState
  source: 'ambient' | 'timed' | 'held'
  /** Line of the active reaction, null for ambient. */
  line: string | null
  /** Id of the active reaction, 0 when ambient. */
  reactionId: number
  ambient: BunnyState
}

export interface ReactionBus {
  /** Timed_Reaction. Invalid state: ignored. Returns the reaction id, or 0 when ignored. */
  react(state: unknown, opts?: ReactionOptions): number
  /** Held_Reaction. Returns an idempotent release handle (a no-op when the state is invalid). */
  hold(state: unknown, opts?: { line?: string }): () => void
  setAmbient(state: unknown): void
  getSnapshot(): BunnySnapshot
  subscribe(listener: () => void): () => void
  /** Tests only: clears timers, holds and ambient. */
  reset(): void
}

export const DEFAULT_REACTION_MS = 2500
export const MIN_REACTION_MS = 100
export const MAX_REACTION_MS = 60000
const MAX_LINE = 120
const DEFAULT_AMBIENT: BunnyState = 'happy'

interface Entry {
  id: number
  state: BunnyState
  line: string | null
}

interface TimedEntry extends Entry {
  timer: ReturnType<typeof setTimeout>
}

const noop = () => {}

function normalizeLine(line: unknown): string | null {
  if (typeof line !== 'string') return null
  const t = line.trim()
  if (!t) return null
  return t.length > MAX_LINE ? `${t.slice(0, MAX_LINE - 1)}…` : t
}

function durationOf(ms: unknown): number {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return DEFAULT_REACTION_MS
  return Math.min(MAX_REACTION_MS, Math.max(MIN_REACTION_MS, ms))
}

export function createReactionBus(): ReactionBus {
  let timed: TimedEntry | null = null
  let held: Entry[] = []
  let ambient: BunnyState = DEFAULT_AMBIENT
  let nextId = 0
  const listeners = new Set<() => void>()

  const build = (): BunnySnapshot => {
    const top: Entry | null = timed ?? held[held.length - 1] ?? null
    if (!top) return { state: ambient, source: 'ambient', line: null, reactionId: 0, ambient }
    return {
      state: top.state,
      source: top === timed ? 'timed' : 'held',
      line: top.line,
      reactionId: top.id,
      ambient,
    }
  }

  let snapshot = build()

  /** Rebuilds the snapshot and notifies only when something visible changed. */
  const update = () => {
    const next = build()
    if (
      next.state === snapshot.state &&
      next.source === snapshot.source &&
      next.line === snapshot.line &&
      next.reactionId === snapshot.reactionId &&
      next.ambient === snapshot.ambient
    ) {
      return
    }
    snapshot = next
    for (const l of [...listeners]) l()
  }

  const clearTimed = () => {
    if (timed) clearTimeout(timed.timer)
    timed = null
  }

  const react: ReactionBus['react'] = (state, opts) => {
    if (!isBunnyState(state)) return 0
    clearTimed()
    const id = ++nextId
    const entry: TimedEntry = {
      id,
      state,
      line: normalizeLine(opts?.line),
      timer: setTimeout(() => {
        if (timed === entry) {
          timed = null
          update()
        }
      }, durationOf(opts?.durationMs)),
    }
    timed = entry
    update()
    return id
  }

  const hold: ReactionBus['hold'] = (state, opts) => {
    if (!isBunnyState(state)) return noop
    clearTimed()
    const entry: Entry = { id: ++nextId, state, line: normalizeLine(opts?.line) }
    held = [...held, entry]
    update()
    let released = false
    return () => {
      if (released) return
      released = true
      // Compare by identity so a stale handle never removes a hold made after reset().
      if (!held.includes(entry)) return
      held = held.filter((h) => h !== entry)
      update()
    }
  }

  const setAmbient: ReactionBus['setAmbient'] = (state) => {
    if (!isBunnyState(state)) return
    ambient = state
    update()
  }

  return {
    react,
    hold,
    setAmbient,
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    reset: () => {
      clearTimed()
      held = []
      ambient = DEFAULT_AMBIENT
      nextId = 0
      update()
    },
  }
}

export const defaultBus: ReactionBus = createReactionBus()

export const BunnyBusContext = createContext<ReactionBus>(defaultBus)

/** Gives a subtree its own bus (tests and isolation). */
export function BunnyBusProvider({ bus, children }: { bus: ReactionBus; children?: ReactNode }) {
  return createElement(BunnyBusContext.Provider, { value: bus }, children)
}

export const useBunnyBus = (): ReactionBus => useContext(BunnyBusContext)

export function useBunnySnapshot(): BunnySnapshot {
  const bus = useBunnyBus()
  return useSyncExternalStore(bus.subscribe, bus.getSnapshot, bus.getSnapshot)
}
