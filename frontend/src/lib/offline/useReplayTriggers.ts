/**
 * Replay triggers (Phase 10 Part B, Requirements 14.1-14.6, 14.10, 14.12).
 * Starts a Replay of the Current_User's Queued_Entries on the window `online` event, on app start and
 * sign-in (once the store is open and a user is signed in), when the page becomes visible, and every
 * 60 s while entries wait and the Connectivity_State is `online`. At most one Replay runs per tab.
 * After a 401 every trigger pauses until the same user signs in again (a new sign-in changes
 * `signInKey`). Each dropped entry shows a content-free Quiet_Error. After each Replay `refresh()` runs
 * so confirmed and dropped entries leave the waiting list.
 * Exports: REPLAY_INTERVAL_MS, REPLAY_DROPPED_MESSAGE, ReplayTriggersOptions, ReplayTriggersState,
 * useReplayTriggers.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useToast } from '../../components/ui/Toast'
import { emitRecordSaved } from '../bunny/activity'
import { records } from '../records'
import { getConnectivity, useConnectivity } from './connectivity'
import type { QueueStore } from './queue'
import { isReplayRunning, replay, type ReplayResult, type ReplaySync } from './replay'

/** Time between timer-started Replays while entries wait and the state is `online` (Requirement 14.4). */
export const REPLAY_INTERVAL_MS = 60_000

/** Content-free Quiet_Error shown for each entry removed after an isolated 400 (Requirement 14.12). */
export const REPLAY_DROPPED_MESSAGE = "One saved-offline log couldn't be synced and was removed from this device."

/** Reads `records.sync` at call time so tests can replace it with `vi.spyOn(records, 'sync')`. */
const defaultSync: ReplaySync = (items) => records.sync(items)

export interface ReplayTriggersOptions {
  /** The opened queue store; null while opening or when IndexedDB is unavailable (no Replay then). */
  store: QueueStore | null
  /** Current_User id, or null when signed out (no Replay then). */
  userId: string | null
  /** Changes on every sign-in (the session token); a new value lifts a 401 pause. */
  signInKey: string | null
  /** Whether the Current_User has Queued_Entries; the 60 s timer runs only while true. */
  hasWaiting: boolean
  /** Reloads the displayed waiting list; called after every Replay that ran. */
  refresh: () => Promise<void>
  /** The Sync_API call. Defaults to `records.sync`. */
  sync?: ReplaySync
}

export interface ReplayTriggersState {
  /** True after a 401 until the same user signs in again. */
  paused: boolean
  /**
   * Starts a Replay now unless triggers are paused, no user or store is available, or one is running.
   * Resolves with the result, or null when nothing ran.
   */
  replayNow: () => Promise<ReplayResult | null>
}

interface PauseKey {
  userId: string
  signInKey: string | null
}

export function useReplayTriggers({
  store,
  userId,
  signInKey,
  hasWaiting,
  refresh,
  sync = defaultSync,
}: ReplayTriggersOptions): ReplayTriggersState {
  const toast = useToast()
  const connectivity = useConnectivity()
  const [pausedFor, setPausedFor] = useState<PauseKey | null>(null)
  const paused = pausedFor !== null && pausedFor.userId === userId && pausedFor.signInKey === signInKey

  // Latest values for the stable trigger callback.
  const latest = useRef({ store, userId, signInKey, refresh, sync, toast, pausedFor })
  useEffect(() => {
    latest.current = { store, userId, signInKey, refresh, sync, toast, pausedFor }
  })
  const inFlight = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const replayNow = useCallback(async (): Promise<ReplayResult | null> => {
    const { store: s, userId: uid, signInKey: key, sync: send } = latest.current
    if (!s || !uid) return null
    const pause = latest.current.pausedFor
    if (pause && pause.userId === uid && pause.signInKey === key) return null
    if (inFlight.current || isReplayRunning()) return null
    inFlight.current = true
    let result: ReplayResult | null = null
    try {
      result = await replay(s, uid, send, {
        isOnline: () => getConnectivity() === 'online',
        // A queued create emits nothing; Bunny progress changes only once the server confirms it (13.5).
        onRemoved: (entry) => emitRecordSaved(entry.type),
        onDropped: () => {
          if (mounted.current) latest.current.toast.show(REPLAY_DROPPED_MESSAGE, 'error')
        },
        onAuthRequired: () => {
          const next = { userId: uid, signInKey: key }
          // Pause synchronously so a trigger firing before the re-render is ignored too.
          latest.current.pausedFor = next
          if (mounted.current) setPausedFor(next)
        },
      })
    } catch {
      // Store failure: entries stay queued for the next trigger.
    } finally {
      inFlight.current = false
    }
    if (result?.skipped) return result
    if (mounted.current && latest.current.userId === uid) {
      try {
        await latest.current.refresh()
      } catch {
        // The next refresh tries again.
      }
    }
    return result
  }, [])

  // App start and sign-in: once the store is open for a signed-in user. A new sign-in changes signInKey.
  useEffect(() => {
    if (store && userId) void replayNow()
  }, [store, userId, signInKey, replayNow])

  // The window `online` event and the page becoming visible.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const onOnline = (): void => {
      void replayNow()
    }
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') void replayNow()
    }
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('online', onOnline)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [replayNow])

  // Every 60 s while entries wait and the state is `online`; stops when the queue empties or on pause.
  const timerActive = !!store && !!userId && hasWaiting && connectivity === 'online' && !paused
  useEffect(() => {
    if (!timerActive) return
    const id = setInterval(() => {
      void replayNow()
    }, REPLAY_INTERVAL_MS)
    return () => clearInterval(id)
  }, [timerActive, replayNow])

  return { paused, replayNow }
}
