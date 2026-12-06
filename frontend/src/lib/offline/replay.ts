/**
 * Offline replay (Phase 10 Part B, Requirement 14): sends the Current_User's Queued_Entries to the
 * Sync_API in queue order, in batches of at most 25, each with its original type, clientId, date, and
 * data. Confirmed entries leave the queue. A Network_Failure, 5xx, 429, or 401 keeps every unconfirmed
 * entry and stops; a 400 bisects the batch until the single rejected entry is isolated and dropped.
 * Because the Sync_API commits each item separately, resending earlier items of a 400 batch is safe:
 * clientId idempotency returns the stored records, so they confirm with no duplicate (14.13).
 * Exports: REPLAY_BATCH_SIZE, ReplaySync, ReplayCallbacks, ReplayStopReason, ReplayResult, replay,
 * isReplayRunning.
 */
import { ApiError } from '../api'
import type { RecordView, SyncItem } from '../records'
import type { QueuedEntry, QueueStore } from './queue'

/** Largest batch sent in one Sync_API request (Requirement 14.7). */
export const REPLAY_BATCH_SIZE = 25

/**
 * The Sync_API call. `records.sync` from `lib/records.ts` satisfies it; tests pass a fake so no
 * network is needed. It must reject with an `ApiError` carrying the HTTP status (0 for a Network_Failure).
 */
export type ReplaySync = (items: SyncItem[]) => Promise<{ records: ReadonlyArray<Pick<RecordView, 'clientId'>> }>

export interface ReplayCallbacks {
  /** Called once for each entry removed because the Sync_API confirmed its clientId. */
  onRemoved?: (entry: QueuedEntry) => void
  /** Called once for each entry removed after an isolated 400; show a content-free Quiet_Error (14.12). */
  onDropped?: (entry: QueuedEntry) => void
  /** Called on a 401; the caller pauses replay until the same user signs in again (14.10). */
  onAuthRequired?: () => void
  /** Checked before each request; returning false stops the replay as `network`. */
  isOnline?: () => boolean
}

/** Why a replay stopped early; every unconfirmed entry stays queued. */
export type ReplayStopReason = 'network' | 'server' | 'rate-limited' | 'auth'

export interface ReplayResult {
  /** Items sent across every Sync_API request, counting bisection resends. */
  sent: number
  /** Entries removed because the Sync_API confirmed their clientId. */
  confirmed: number
  /** Entries removed after an isolated 400. */
  dropped: number
  /** Present when the replay stopped before reaching the end of the queue snapshot. */
  stopped?: ReplayStopReason
  /** True when another replay was already running in this tab, so this call did nothing. */
  skipped?: true
}

type Outcome = 'ok' | 'reject' | ReplayStopReason

/** Maps a sync failure to an outcome. Unknown errors keep the entries and stop, like a 5xx. */
function classify(err: unknown): Outcome {
  if (err instanceof TypeError) return 'network'
  if (!(err instanceof ApiError)) return 'server'
  if (err.status === 0) return 'network'
  if (err.status === 400) return 'reject'
  if (err.status === 401) return 'auth'
  if (err.status === 429) return 'rate-limited'
  return 'server'
}

/** The SyncItem for an entry: original type, clientId, and data; the date only when one is stored. */
function toItem(entry: QueuedEntry): SyncItem {
  const item: SyncItem = { type: entry.type, clientId: entry.clientId, data: entry.data }
  if (entry.date !== null) item.date = entry.date
  return item
}

// Per-tab single-flight guard (Requirement 14.5).
let running = false

/** Whether a replay is currently running in this tab. */
export const isReplayRunning = (): boolean => running

/**
 * Replays `userId`'s Queued_Entries once. Returns immediately with `skipped: true` when a replay is
 * already running in this tab. Store failures reject the promise; the guard is always released.
 */
export async function replay(
  store: QueueStore,
  userId: string,
  sync: ReplaySync,
  callbacks: ReplayCallbacks = {},
): Promise<ReplayResult> {
  if (running) return { sent: 0, confirmed: 0, dropped: 0, skipped: true }
  running = true
  const result: ReplayResult = { sent: 0, confirmed: 0, dropped: 0 }
  try {
    // A snapshot of this user's entries in queue order; entries left unconfirmed wait for the next trigger.
    const entries = (await store.list(userId)).filter((e) => e.userId === userId)

    const send = async (batch: QueuedEntry[]): Promise<Outcome> => {
      if (callbacks.isOnline && !callbacks.isOnline()) return 'network'
      result.sent += batch.length
      let confirmedIds: Set<string>
      try {
        const res = await sync(batch.map(toItem))
        confirmedIds = new Set(
          (res?.records ?? []).map((r) => r.clientId).filter((c): c is string => typeof c === 'string'),
        )
      } catch (err) {
        const outcome = classify(err)
        if (outcome !== 'reject') return outcome
        if (batch.length === 1) {
          const [entry] = batch
          await store.removeById(userId, entry.id)
          result.dropped += 1
          callbacks.onDropped?.(entry)
          return 'ok'
        }
        // Bisect: resend each half until every rejected entry is isolated (Requirement 14.11).
        const mid = Math.ceil(batch.length / 2)
        const left = await send(batch.slice(0, mid))
        if (left !== 'ok') return left
        return send(batch.slice(mid))
      }
      const confirmed = batch.filter((e) => confirmedIds.has(e.clientId))
      if (confirmed.length > 0) {
        await store.removeByClientIds(userId, [...new Set(confirmed.map((e) => e.clientId))])
        result.confirmed += confirmed.length
        for (const entry of confirmed) callbacks.onRemoved?.(entry)
      }
      return 'ok'
    }

    for (let i = 0; i < entries.length; i += REPLAY_BATCH_SIZE) {
      const outcome = await send(entries.slice(i, i + REPLAY_BATCH_SIZE))
      if (outcome !== 'ok' && outcome !== 'reject') {
        result.stopped = outcome
        if (outcome === 'auth') callbacks.onAuthRequired?.()
        break
      }
    }
    return result
  } finally {
    running = false
  }
}
