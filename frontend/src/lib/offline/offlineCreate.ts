/**
 * Offline create path (Phase 10, Requirements 12.1-12.3, 12.6, 12.8, 12.9; design section 9).
 * Only the four Allowed_Offline_Types belong here. Excluded types must call `records.create` directly
 * and keep their existing failure behavior; this module rejects them with reason 'type' without any request.
 * The clientId is generated once up front, so the online attempt and any Queued_Entry share it and a
 * later replay is idempotent.
 */
import { ApiError } from '../api'
import { newClientId, records, type RecordClientId, type RecordView } from '../records'
import { getConnectivity } from './connectivity'
import { enqueue, isAllowedOfflineType, type AllowedOfflineType, type QueueStore } from './queue'

export type OfflineRejectReason = 'unavailable' | 'full' | 'type' | 'invalid' | 'server'

export type OfflineCreateResult<T> =
  | { kind: 'saved'; record: RecordView<T> }
  | { kind: 'queued'; type: AllowedOfflineType; clientId: RecordClientId }
  | { kind: 'rejected'; reason: OfflineRejectReason; error?: unknown }

/**
 * What a hook's create returns for a 'queued' result: the entry is stored on the device and waits to sync
 * (Requirements 12.1, 13.1). Callers treat it as a success for form purposes; it holds no server record.
 */
export interface QueuedSave {
  readonly queued: true
  readonly clientId?: RecordClientId
}

export const isQueuedSave = (x: unknown): x is QueuedSave =>
  typeof x === 'object' && x !== null && (x as { queued?: unknown }).queued === true

/** A request that ended without an HTTP response: ApiError status 0, or a raw fetch TypeError. */
export const isNetworkFailure = (error: unknown): boolean =>
  (error instanceof ApiError && error.status === 0) || error instanceof TypeError

/** Stores the entry; a missing or failing store (IndexedDB unavailable) maps to 'unavailable'. */
async function queueEntry<T>(
  store: QueueStore | null,
  userId: string,
  type: AllowedOfflineType,
  clientId: RecordClientId,
  date: string | null,
  data: T,
  cause?: unknown,
): Promise<OfflineCreateResult<T>> {
  if (!store) return { kind: 'rejected', reason: 'unavailable', error: cause }
  try {
    const result = await enqueue(store, userId, type, clientId, date, data)
    switch (result) {
      case 'queued':
        return { kind: 'queued', type, clientId }
      case 'rejected-full':
        return { kind: 'rejected', reason: 'full', error: cause }
      case 'rejected-type':
        return { kind: 'rejected', reason: 'type', error: cause }
      default:
        return { kind: 'rejected', reason: 'invalid', error: cause }
    }
  } catch (error) {
    return { kind: 'rejected', reason: 'unavailable', error }
  }
}

/**
 * Creates an allowed-type record, or queues it when the device is offline or the request hits a
 * Network_Failure. Any HTTP error (400, 401, 5xx, ...) is never queued: it returns rejected 'server'
 * with the ApiError so the caller shows its existing error. Every 'rejected' result means the caller
 * uses its existing Quiet_Error path. Never throws.
 */
export async function createMaybeOffline<T = Record<string, unknown>>(
  store: QueueStore | null,
  userId: string,
  type: string,
  date: string | null,
  data: T,
): Promise<OfflineCreateResult<T>> {
  if (!isAllowedOfflineType(type)) return { kind: 'rejected', reason: 'type' }
  const clientId = newClientId()
  if (getConnectivity() === 'offline') return queueEntry(store, userId, type, clientId, date, data)
  try {
    const record = await records.create<T>(type, { clientId, date, data })
    return { kind: 'saved', record }
  } catch (error) {
    if (isNetworkFailure(error)) return queueEntry(store, userId, type, clientId, date, data, error)
    return { kind: 'rejected', reason: 'server', error }
  }
}
