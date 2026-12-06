/**
 * Offline context (Phase 10 Part B, Requirements 12.8, 12.9, 13.2, 13.3, 15.5, 15.6).
 * Opens the queue store once, loads only the Current_User's Queued_Entries on app start and sign-in,
 * and exposes them for Waiting_Marker display. `createOffline` wraps `createMaybeOffline` and shows a
 * content-free Quiet_Error on every rejection; it returns the result so callers keep their form values.
 * The in-memory list is dropped whenever the Current_User changes, signs out, or the session is cleared
 * (`lib/offline/lifecycle.ts`), and Replay stops until the next sign-in. Entries stay in the store
 * (only Log out confirmation and account deletion call `clearOfflineQueue`).
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useToast } from '../../components/ui/Toast'
import { useAuth } from '../auth'
import { openDefaultQueueStore } from './indexedDbStore'
import { isClearedSession, subscribeOfflineSessionClear, type ClearedSession } from './lifecycle'
import { createMaybeOffline, type OfflineCreateResult } from './offlineCreate'
import type { AllowedOfflineType, QueuedEntry, QueueStore } from './queue'
import { useReplayTriggers } from './useReplayTriggers'

export interface OfflineContextValue {
  /** The opened queue store; null while opening or when IndexedDB is unavailable. */
  store: QueueStore | null
  /** True once the store open attempt has finished (successfully or not). */
  storeReady: boolean
  /** Current_User id, or null when signed out. */
  userId: string | null
  /** The Current_User's Queued_Entries in queue order. */
  entries: readonly QueuedEntry[]
  waitingCount: number
  /** The Current_User's Queued_Entries of `type` for Record_Date `date`, in queue order. */
  waiting: (type: AllowedOfflineType, date: string | null) => QueuedEntry[]
  /**
   * Creates the record online, or queues it when offline or on a Network_Failure. Shows a Quiet_Error for
   * every 'rejected' result and never clears caller state; refreshes the list after a 'queued' result.
   */
  createOffline: <T = Record<string, unknown>>(type: AllowedOfflineType, date: string | null, data: T) => Promise<OfflineCreateResult<T>>
  /** Reloads the Current_User's entries from the store (after an enqueue or a replay removal). */
  refresh: () => Promise<void>
}

export type QueueStoreOpener = () => QueueStore | null | Promise<QueueStore | null>

export interface OfflineProviderProps {
  children: ReactNode
  /** Fixed store read once on mount (tests pass a MemoryQueueStore); `null` simulates IndexedDB being unavailable. */
  store?: QueueStore | null
  /** Store opener read once on mount when `store` is not given. Defaults to `openDefaultQueueStore`. */
  openStore?: QueueStoreOpener
}

const OfflineContext = createContext<OfflineContextValue | null>(null)

const EMPTY: readonly QueuedEntry[] = Object.freeze([])

/** Content-free Quiet_Error copy for a rejected create (Requirements 12.8, 12.9). */
export function offlineRejectMessage(result: Extract<OfflineCreateResult<unknown>, { kind: 'rejected' }>): string {
  switch (result.reason) {
    case 'full':
      return 'Too many logs are waiting on this device. Try again once they have synced.'
    case 'unavailable':
      return "Couldn't save this log on this device. Please try again."
    case 'server':
      // Same text the existing create paths show for a failed request.
      return result.error instanceof Error && result.error.message ? result.error.message : 'Something went wrong'
    default:
      return "Couldn't save this log. Please check it and try again."
  }
}

interface Loaded {
  userId: string
  entries: QueuedEntry[]
}

export function OfflineProvider({ children, store: storeProp, openStore }: OfflineProviderProps) {
  const { user, token: signInToken } = useAuth()
  const toast = useToast()
  const authUserId = user?.id ?? null
  // After a session clear (Task 11.12) the cleared session counts as signed out here even while the auth
  // state still holds its user (an `expired` clear only empties storage), so the list stays empty and
  // Replay stops until the next sign-in brings a new token. Nothing is deleted from the store.
  const [cleared, setCleared] = useState<ClearedSession | null>(null)
  const userId = isClearedSession(cleared, authUserId, signInToken) ? null : authUserId

  // `store` and `openStore` are read once on mount. The gate exists from the first render, so a child
  // that calls createOffline in its own mount effect (which runs before this one) still waits for the store.
  const initial = useRef({ fixed: storeProp, opener: openStore ?? openDefaultQueueStore })
  const [gate] = useState(() => {
    let resolve!: (s: QueueStore | null) => void
    const promise = new Promise<QueueStore | null>((r) => {
      resolve = r
    })
    return { promise, resolve }
  })
  const [opened, setOpened] = useState<{ store: QueueStore | null } | null>(null)

  useEffect(() => {
    let live = true
    const { fixed, opener } = initial.current
    const pending: Promise<QueueStore | null> =
      fixed !== undefined ? Promise.resolve(fixed) : Promise.resolve().then(opener).catch(() => null)
    void pending.then((s) => {
      gate.resolve(s)
      if (live) setOpened({ store: s })
    })
    return () => {
      live = false
    }
  }, [gate])

  const [loaded, setLoaded] = useState<Loaded | null>(null)
  // Drop the previous user's list during render as soon as the Current_User changes or signs out.
  const [owner, setOwner] = useState<string | null>(userId)
  if (owner !== userId) {
    setOwner(userId)
    setLoaded(null)
  }

  const userIdRef = useRef(userId)
  useEffect(() => {
    userIdRef.current = userId
  }, [userId])

  const refreshSeq = useRef(0)
  const refresh = useCallback(async (): Promise<void> => {
    const uid = userId
    const seq = ++refreshSeq.current
    if (!uid) return
    const s = await gate.promise
    if (!s) return
    try {
      const list = await s.list(uid)
      if (seq === refreshSeq.current && userIdRef.current === uid) setLoaded({ userId: uid, entries: list })
    } catch {
      // Store read failed: keep the list we have; the next refresh tries again.
    }
  }, [userId, gate])

  // Any session clear (signout or expired): drop the in-memory list synchronously and stop Replay, but
  // delete nothing from the store (Requirement 15.5, design Decision 2).
  const sessionRef = useRef<{ userId: string | null; signInKey: string | null }>({ userId: authUserId, signInKey: signInToken })
  useEffect(() => {
    sessionRef.current = { userId: authUserId, signInKey: signInToken }
  }, [authUserId, signInToken])
  useEffect(
    () =>
      subscribeOfflineSessionClear(() => {
        const { userId: uid, signInKey } = sessionRef.current
        // Discard any in-flight refresh so it cannot repopulate the list after the clear.
        refreshSeq.current++
        userIdRef.current = null
        setLoaded(null)
        if (uid) setCleared({ userId: uid, signInKey })
      }),
    [],
  )

  // App start and sign-in: load only the Current_User's entries once the store is open.
  useEffect(() => {
    if (opened && userId) void refresh()
  }, [opened, userId, refresh])

  // Replay triggers (Task 10.7): records.sync is the default sync function; refresh() after each Replay
  // makes confirmed or dropped entries leave the displayed list. The token changes on every sign-in.
  // After a session clear `userId` is null, which clears the 60 s timer and makes every trigger a no-op.
  useReplayTriggers({
    store: opened?.store ?? null,
    userId,
    signInKey: signInToken,
    hasWaiting: !!loaded && loaded.userId === userId && loaded.entries.length > 0,
    refresh,
  })

  const createOffline = useCallback(
    async <T,>(type: AllowedOfflineType, date: string | null, data: T): Promise<OfflineCreateResult<T>> => {
      const uid = userId
      let result: OfflineCreateResult<T>
      if (!uid) {
        result = { kind: 'rejected', reason: 'unavailable' }
      } else {
        result = await createMaybeOffline<T>(await gate.promise, uid, type, date, data)
      }
      if (result.kind === 'queued') await refresh()
      else if (result.kind === 'rejected') toast.show(offlineRejectMessage(result), 'error')
      return result
    },
    [userId, gate, refresh, toast],
  )

  const entries = loaded && loaded.userId === userId ? loaded.entries : EMPTY

  const waiting = useCallback(
    (type: AllowedOfflineType, date: string | null) => entries.filter((e) => e.type === type && e.date === date),
    [entries],
  )

  const value = useMemo<OfflineContextValue>(
    () => ({
      store: opened?.store ?? null,
      storeReady: opened !== null,
      userId,
      entries,
      waitingCount: entries.length,
      waiting,
      createOffline,
      refresh,
    }),
    [opened, userId, entries, waiting, createOffline, refresh],
  )

  return <OfflineContext.Provider value={value}>{children}</OfflineContext.Provider>
}

export function useOffline(): OfflineContextValue {
  const ctx = useContext(OfflineContext)
  if (!ctx) throw new Error('useOffline must be used inside OfflineProvider')
  return ctx
}

/** The offline context, or null outside OfflineProvider (isolated hook tests). Never throws. */
export function useOptionalOffline(): OfflineContextValue | null {
  return useContext(OfflineContext)
}
