/**
 * Unlock_Engine runtime (Requirement 8.4 to 8.10). Mounted once through `BunnyRuntime`.
 *
 * - Session sync: fetches water, meal and symptom records after the profile checkpoint
 *   (`bunnyCountedThrough`), or the full history when there is no valid checkpoint.
 * - Keeps today's records live: a saved water, meal or symptom record re-fetches today's records of that type.
 * - Evaluates on one promise chain, so overlapping triggers (and StrictMode) never send two PATCHes for one change.
 * - Writes the active day, the once-a-day checkpoint and new unlocks with a single `PATCH /api/me/profile`.
 *
 * Stored counts never decrease and stored unlocks are never dropped. Nothing is written for a signed-out user.
 */
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { useToast } from '../../components/ui/Toast'
import { ApiError, getToken } from '../api'
import { useAuth, useOptionalProfile, type User } from '../auth'
import { addDays, parseISO, toISO, todayISO } from '../dates'
import { DEFAULT_BUNNY_NAME, parseProfile, type BloomlyProfile } from '../profile'
import { records, type RecordView } from '../records'
import { onRecordSaved } from './activity'
import { MINUTE_MS } from './ambient'
import { findItem } from './catalog'
import { useBunnyBus } from './reactionBus'
import {
  countContextOf,
  countRange,
  countsFromProfile,
  dayCounts,
  evaluateUnlocks,
  foldRecords,
  nextActiveDay,
  validCheckpoint,
  type ActivityCounts,
  type DayFold,
  type RangeCounts,
} from './unlock'

// ---------------------------------------------------------------------------------------------
// Activity counts store (progress for the Customization_Screen)
// ---------------------------------------------------------------------------------------------

export interface ActivityCountsSnapshot {
  counts: ActivityCounts
  /** True once the engine has synced records for the current day; before that counts are lower bounds. */
  ready: boolean
}

type Listener = () => void

function sameCounts(a: ActivityCounts, b: ActivityCounts): boolean {
  return (
    a.onboardingCompleted === b.onboardingCompleted &&
    a.activeDays === b.activeDays &&
    a.waterGoalDays === b.waterGoalDays &&
    a.mealsLogged === b.mealsLogged &&
    a.periodDaysLogged === b.periodDaysLogged
  )
}

function createActivityCountsStore() {
  /** null while no engine is running (outside AppLayout or signed out). */
  let snapshot: ActivityCountsSnapshot | null = null
  const listeners = new Set<Listener>()
  const notify = () => {
    for (const l of [...listeners]) l()
  }
  return {
    getSnapshot: (): ActivityCountsSnapshot | null => snapshot,
    subscribe: (listener: Listener): (() => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    /** Publishes counts. Does not notify when nothing changed. */
    set(next: ActivityCountsSnapshot): void {
      if (snapshot && snapshot.ready === next.ready && sameCounts(snapshot.counts, next.counts)) return
      snapshot = { counts: { ...next.counts }, ready: next.ready }
      notify()
    },
    /** Engine stopped (unmount, user change, sign-out). Readers fall back to the profile. */
    clear(): void {
      if (snapshot === null) return
      snapshot = null
      notify()
    },
  }
}

export const activityCountsStore = createActivityCountsStore()

/** Current Activity_Counts. Without a running engine (outside AppLayout) they come from the profile keys. */
export function useActivityCounts(): ActivityCountsSnapshot {
  const snapshot = useSyncExternalStore(
    activityCountsStore.subscribe,
    activityCountsStore.getSnapshot,
    activityCountsStore.getSnapshot,
  )
  const profile = useOptionalProfile()
  const fallback = useMemo(() => ({ counts: countsFromProfile(profile), ready: false }), [profile])
  return snapshot ?? fallback
}

// ---------------------------------------------------------------------------------------------
// Engine helpers
// ---------------------------------------------------------------------------------------------

type CountedType = 'water' | 'meal' | 'symptom'
const COUNTED_TYPES: readonly CountedType[] = ['water', 'meal', 'symptom']
const isCountedType = (t: string): t is CountedType => (COUNTED_TYPES as readonly string[]).includes(t)

/** Delay between a record save and the re-fetch of today's records of that type (8.5). */
export const RECORD_REFRESH_DEBOUNCE_MS = 250
/** Sync retry delays after 1, 2, 3, 4 and 5+ failures. */
export const SYNC_BACKOFF_MS: readonly number[] = [1, 2, 4, 8, 15].map((m) => m * MINUTE_MS)
export const UNLOCK_LINE = 'Look what we unlocked together!'

const MAX_COUNT = 100_000
const ZERO: RangeCounts = { water: 0, meals: 0, period: 0 }

const shiftDay = (day: string, n: number): string => toISO(addDays(parseISO(day), n))
const cap = (n: number): number => Math.min(MAX_COUNT, Math.max(0, Math.floor(n)))
const addRange = (a: RangeCounts, b: RangeCounts): RangeCounts => ({
  water: a.water + b.water,
  meals: a.meals + b.meals,
  period: a.period + b.period,
})
const emptyFold = (): DayFold => ({ waterMl: new Map(), meals: new Map(), symptomDays: new Set() })

function pick<V>(m: Map<string, V>, day: string): Map<string, V> {
  return m.has(day) ? new Map([[day, m.get(day) as V]]) : new Map()
}

/** The part of a fold dated `day`. */
function sliceDay(f: DayFold, day: string): DayFold {
  return {
    waterMl: pick(f.waterMl, day),
    meals: pick(f.meals, day),
    symptomDays: f.symptomDays.has(day) ? new Set([day]) : new Set(),
  }
}

const storedRange = (p: BloomlyProfile): RangeCounts => ({
  water: p.bunnyWaterGoalDays ?? 0,
  meals: p.bunnyMealsLogged ?? 0,
  period: p.bunnyPeriodDaysLogged ?? 0,
})

/** "A", "A and B", "A, B and C". */
function joinLabels(labels: string[]): string {
  if (labels.length <= 1) return labels.join('')
  return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`
}

/** Toast text for newly unlocked ids (8.7). */
export function unlockToastText(name: string, added: readonly string[]): string {
  return `New for ${name}: ${joinLabels(added.map((id) => findItem(id)?.label ?? id))}! 🎀`
}

export function syncBackoffMs(failures: number): number {
  return SYNC_BACKOFF_MS[Math.min(Math.max(failures, 1), SYNC_BACKOFF_MS.length) - 1]
}

interface EngineMemory {
  /** Today at the last sync. */
  day: string
  /** Counts for days <= yesterday. null until the first successful sync of `day`. */
  closed: RangeCounts | null
  /** Today's records only. */
  todayFold: DayFold
  /** Consecutive failed syncs; drives the backoff. */
  syncFailures: number
  writeFailed: null | 'retry-on-tick' | 'retry-on-trigger'
  /** Records fetched by the last successful sync and the checkpoint they start after. */
  synced: { checkpoint: string | null; fold: DayFold } | null
  /** Earliest time the 60 s tick may retry a failed sync. */
  syncRetryAt: number
}

const newMemory = (day: string): EngineMemory => ({
  day,
  closed: null,
  todayFold: emptyFold(),
  syncFailures: 0,
  writeFailed: null,
  synced: null,
  syncRetryAt: 0,
})

/**
 * Counts for closed days (<= yesterday) against profile `p`: the stored checkpoint counts plus the synced days
 * after that checkpoint. When the profile checkpoint has moved behind the synced range, the sync-time value is kept.
 */
function closedFor(mem: EngineMemory, p: BloomlyProfile, today: string): RangeCounts | null {
  const s = mem.synced
  if (!s || mem.day !== today) return null
  const yesterday = shiftDay(today, -1)
  const ctx = countContextOf(p)
  const cp = validCheckpoint(p, today)
  if (cp !== null && (s.checkpoint === null || cp >= s.checkpoint)) {
    return addRange(storedRange(p), countRange(s.fold, shiftDay(cp, 1), yesterday, ctx))
  }
  if (cp === null && s.checkpoint === null) return countRange(s.fold, null, yesterday, ctx)
  return mem.closed
}

interface Plan {
  counts: ActivityCounts
  patch: Record<string, unknown>
  added: string[]
  closed: RangeCounts | null
}

/** Activity_Counts for today and the profile patch they call for. Pure apart from reading `mem`. */
function plan(mem: EngineMemory, p: BloomlyProfile, today: string): Plan {
  const yesterday = shiftDay(today, -1)
  const stored = countsFromProfile(p)
  const closed = closedFor(mem, p, today)
  const live = mem.day === today ? dayCounts(mem.todayFold, today, countContextOf(p)) : ZERO
  // Without a sync the checkpoint values are a lower bound. Today's live records add to them only when the
  // checkpoint cannot already include today (valid checkpoint, or none at all).
  const liveAddsToStored = validCheckpoint(p, today) !== null || p.bunnyCountedThrough === undefined
  const rec = closed ? addRange(closed, live) : liveAddsToStored ? addRange(storedRange(p), live) : storedRange(p)
  const active = nextActiveDay(p, today)
  const counts: ActivityCounts = {
    onboardingCompleted: stored.onboardingCompleted,
    activeDays: active ? active.bunnyActiveDays : stored.activeDays,
    waterGoalDays: Math.max(stored.waterGoalDays, rec.water),
    mealsLogged: Math.max(stored.mealsLogged, rec.meals),
    periodDaysLogged: Math.max(stored.periodDaysLogged, rec.period),
  }

  const patch: Record<string, unknown> = {}
  if (active) {
    patch.bunnyActiveDays = cap(active.bunnyActiveDays)
    patch.bunnyLastActiveDay = active.bunnyLastActiveDay
  }
  // Checkpoint: freeze closed days once a day. Counts never go below the stored values.
  if (closed && p.bunnyCountedThrough !== yesterday) {
    patch.bunnyCountedThrough = yesterday
    patch.bunnyWaterGoalDays = cap(Math.max(stored.waterGoalDays, closed.water))
    patch.bunnyMealsLogged = cap(Math.max(stored.mealsLogged, closed.meals))
    patch.bunnyPeriodDaysLogged = cap(Math.max(stored.periodDaysLogged, closed.period))
  }
  const { next, added } = evaluateUnlocks(counts, p.bunnyUnlocked ?? [])
  if (added.length > 0) patch.bunnyUnlocked = next
  return { counts, patch, added, closed }
}

const needsFreshProfile = (patch: Record<string, unknown>) => 'bunnyActiveDays' in patch || 'bunnyUnlocked' in patch

// ---------------------------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------------------------

/** Runs the Unlock_Engine for the signed-in user. Call once, inside AuthProvider and ToastProvider. */
export function useUnlockEngine(): void {
  const { user, token, refreshMe, patchProfile } = useAuth()
  const toast = useToast()
  const bus = useBunnyBus()
  const profile = useMemo(() => parseProfile(user?.profile), [user])
  const userId = user && token ? user.id : null

  /** Latest user known to the engine: from render, or from its own GET /me and PATCH responses. */
  const known = useRef<User | null>(user)
  const deps = useRef({ refreshMe, patchProfile, toast, bus })
  const memory = useRef<EngineMemory>(newMemory(todayISO()))
  /** Bumped on every user change and unmount; work from an older generation stops at its next step. */
  const generation = useRef(0)
  const chain = useRef<Promise<void>>(Promise.resolve())
  const runEvaluation = useRef<(forceSync: boolean) => void>(() => {})

  useEffect(() => {
    known.current = user
  }, [user])

  useEffect(() => {
    deps.current = { refreshMe, patchProfile, toast, bus }
  }, [refreshMe, patchProfile, toast, bus])

  // Session setup per signed-in user: memory, record listener, 60 s tick.
  useEffect(() => {
    if (!userId) return
    const gen = ++generation.current
    const uid = userId
    const mem = newMemory(todayISO())
    memory.current = mem
    activityCountsStore.set({ counts: countsFromProfile(parseProfile(known.current?.profile)), ready: false })

    const stale = () => generation.current !== gen || known.current?.id !== uid
    const currentProfile = () => parseProfile(known.current?.profile)
    const publish = (p: Plan) => {
      if (!stale()) activityCountsStore.set({ counts: p.counts, ready: p.closed !== null })
    }

    const enqueue = (job: () => Promise<void>) => {
      chain.current = chain.current.then(job).catch((e) => {
        console.error('Unlock engine failed', e)
      })
    }

    const sync = async (today: string) => {
      const checkpoint = validCheckpoint(currentProfile(), today)
      const range = checkpoint ? { from: shiftDay(checkpoint, 1), to: today } : {}
      try {
        const [water, meals, symptoms] = await Promise.all(COUNTED_TYPES.map((t) => records.list(t, range)))
        if (stale()) return
        const fold = foldRecords(water, meals, symptoms, today)
        mem.day = today
        mem.synced = { checkpoint, fold }
        mem.todayFold = sliceDay(fold, today)
        mem.syncFailures = 0
        mem.syncRetryAt = 0
        mem.closed = null
        mem.closed = closedFor(mem, currentProfile(), today)
      } catch {
        if (stale()) return
        if (mem.day !== today) mem.todayFold = emptyFold()
        mem.day = today
        mem.synced = null
        mem.closed = null
        mem.syncFailures += 1
        mem.syncRetryAt = Date.now() + syncBackoffMs(mem.syncFailures)
      }
    }

    const refreshToday = async (type: CountedType) => {
      const today = todayISO()
      if (mem.day !== today) return // the evaluation re-syncs the new day
      let list: RecordView[]
      try {
        list = await records.list(type, { from: today, to: today })
      } catch {
        return // keep what we had; the evaluation still runs on the lower bound
      }
      if (stale() || mem.day !== today) return
      const f = foldRecords(type === 'water' ? list : [], type === 'meal' ? list : [], type === 'symptom' ? list : [], today)
      if (type === 'water') mem.todayFold.waterMl = pick(f.waterMl, today)
      if (type === 'meal') mem.todayFold.meals = pick(f.meals, today)
      if (type === 'symptom') mem.todayFold.symptomDays = f.symptomDays.has(today) ? new Set([today]) : new Set()
    }

    const evaluate = async (forceSync: boolean) => {
      if (stale() || !getToken()) return
      const today = todayISO()
      if (mem.day !== today || (mem.closed === null && (forceSync || Date.now() >= mem.syncRetryAt))) {
        await sync(today)
        if (stale()) return
      }

      let next = plan(mem, currentProfile(), today)
      publish(next)
      if (needsFreshProfile(next.patch)) {
        let fresh: User
        try {
          fresh = await deps.current.refreshMe()
        } catch {
          if (!stale()) mem.writeFailed = 'retry-on-tick'
          return
        }
        if (stale() || fresh.id !== uid) return
        known.current = fresh
        next = plan(mem, parseProfile(fresh.profile), today)
        publish(next)
      }
      if (Object.keys(next.patch).length === 0) {
        mem.writeFailed = null
        return
      }
      if (stale() || !getToken()) return

      let saved: User
      try {
        saved = await deps.current.patchProfile(next.patch)
      } catch (e) {
        if (stale()) return
        const status = e instanceof ApiError ? e.status : 0
        mem.writeFailed = status === 0 || status >= 500 ? 'retry-on-tick' : 'retry-on-trigger'
        return
      }
      if (stale() || saved.id !== uid) return
      known.current = saved
      mem.writeFailed = null
      if (next.added.length > 0) {
        const name = parseProfile(saved.profile).bunnyName ?? DEFAULT_BUNNY_NAME
        deps.current.toast.show(unlockToastText(name, next.added))
        deps.current.bus.react('excited', { line: UNLOCK_LINE })
      }
    }

    runEvaluation.current = (forceSync) => enqueue(() => evaluate(forceSync))

    const debounce = new Map<CountedType, ReturnType<typeof setTimeout>>()
    const unsubscribe = onRecordSaved((type) => {
      if (!isCountedType(type)) return
      const prev = debounce.get(type)
      if (prev !== undefined) clearTimeout(prev)
      debounce.set(
        type,
        setTimeout(() => {
          debounce.delete(type)
          enqueue(async () => {
            if (stale()) return
            await refreshToday(type)
            await evaluate(true)
          })
        }, RECORD_REFRESH_DEBOUNCE_MS),
      )
    })

    const tick = setInterval(() => {
      const dayChanged = todayISO() !== mem.day
      const retryWrite = mem.writeFailed === 'retry-on-tick'
      const retrySync = mem.closed === null && mem.syncFailures > 0 && Date.now() >= mem.syncRetryAt
      if (dayChanged || retryWrite || retrySync) enqueue(() => evaluate(false))
    }, MINUTE_MS)

    return () => {
      generation.current++
      runEvaluation.current = () => {}
      unsubscribe()
      clearInterval(tick)
      for (const t of debounce.values()) clearTimeout(t)
      debounce.clear()
      activityCountsStore.clear()
    }
  }, [userId])

  // Evaluation triggers, keyed on primitives so a refreshMe or a successful PATCH never loops (8.4, 8.5).
  const { onboardingCompleted, waterGoalMl, lastPeriodStart, cycleLength, periodLength } = profile
  useEffect(() => {
    if (!userId) return
    runEvaluation.current(true)
  }, [userId, onboardingCompleted, waterGoalMl, lastPeriodStart, cycleLength, periodLength])
}
