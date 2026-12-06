/**
 * Offline queue lifecycle (Phase 10 Part B, Requirements 15.5, 15.7, design Decision 2).
 *
 * A session clear (Log out, an expired or rejected JWT) stops Replay and drops the in-memory waiting
 * list so the next person at the device sees nothing, but it never deletes a Queued_Entry from the
 * store. The backend answers HTTP 401 the same way for an expired token and for a user that no longer
 * exists, so the frontend cannot tell "session expired, keep my logs" from "account deleted" on a 401.
 * Keeping the entries is the safe choice: they stay scoped to their user id and replay only after that
 * same user signs in again (Requirement 15.6).
 *
 * The queue is deleted only through `clearOfflineQueue(userId)`: the Log out confirmation calls it, and
 * any account-deletion flow must call `onAccountDeleted(userId)` once `DELETE /api/me` succeeds.
 *
 * Exports: OfflineSessionClearListener, subscribeOfflineSessionClear, ClearedSession, isClearedSession,
 * onAccountDeleted.
 */
import { subscribeSessionClear, type SessionClearReason } from '../api'
import { clearOfflineQueue, type QueueStore } from './queue'

export type OfflineSessionClearListener = (reason: SessionClearReason) => void

/**
 * Calls `listener` synchronously on every session clear (`signout` or `expired`). The listener must
 * only drop in-memory state and stop Replay; it must never delete Queued_Entries (Requirement 15.5).
 * The returned unsubscribe function is idempotent.
 */
export function subscribeOfflineSessionClear(listener: OfflineSessionClearListener): () => void {
  return subscribeSessionClear((reason) => listener(reason))
}

/** The session that was signed in when a session clear happened. */
export interface ClearedSession {
  userId: string
  /** The session token at the time of the clear; a new sign-in brings a different token. */
  signInKey: string | null
}

/**
 * True when `userId` and `signInKey` still describe the session that was cleared, so the offline state
 * must stay empty and Replay stopped. A new sign-in (a new token or another user) is never cleared.
 */
export function isClearedSession(cleared: ClearedSession | null, userId: string | null, signInKey: string | null): boolean {
  return cleared !== null && userId !== null && cleared.userId === userId && cleared.signInKey === signInKey
}

/**
 * Deletes every Queued_Entry of `userId` from this device (Requirement 15.7).
 *
 * Bloomly has no account-deletion UI yet. Any future deletion flow MUST call this after
 * `DELETE /api/me` succeeds, before it clears the session. Do not call it from a 401 or session-clear
 * handler: a 401 looks the same for an expired token and a deleted user, and an expired session must
 * keep its entries (Requirement 15.5). Rejects when no store is passed and none is registered, so a
 * deletion flow can never silently leave entries behind.
 */
export function onAccountDeleted(userId: string, store?: QueueStore): Promise<void> {
  return clearOfflineQueue(userId, store)
}
