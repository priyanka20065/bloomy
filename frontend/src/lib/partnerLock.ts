/**
 * Partner password lock: the short-lived unlock token and the calls that manage the password.
 * The token lives in memory only (never in storage). It is dropped when the app has been in the
 * background for more than two minutes, on sign-out, on a 423 answer and when it expires.
 * Nothing here logs a password or a token.
 */
import { api, ApiError, subscribeSessionClear } from './api'
import { useSyncExternalStore } from 'react'

export const UNLOCK_HEADER = 'X-Partner-Unlock'
/** How long the app may stay in the background before the Partner area locks again. */
export const BACKGROUND_LOCK_MS = 2 * 60 * 1000
const MAX_TIMER_MS = 2_147_000_000

export interface UnlockResult {
  token: string
  expiresAt: string
}

let token: string | null = null
let expiryTimer: ReturnType<typeof setTimeout> | null = null
let hiddenAt: number | null = null
const listeners = new Set<() => void>()

const emit = () => {
  for (const l of [...listeners]) l()
}

/** The current unlock token, or null while the Partner area is locked. */
export const getUnlockToken = (): string | null => token

export function subscribeUnlock(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Drops the token (memory only) and tells subscribers, so the lock screen comes back. */
export function clearUnlock(): void {
  if (expiryTimer !== null) {
    clearTimeout(expiryTimer)
    expiryTimer = null
  }
  if (token === null) return
  token = null
  emit()
}

/** Keeps a new token until its expiry time. A token that is already expired is not kept. */
export function setUnlock(result: UnlockResult): void {
  if (expiryTimer !== null) clearTimeout(expiryTimer)
  expiryTimer = null
  const wait = Date.parse(result.expiresAt) - Date.now()
  if (Number.isFinite(wait)) {
    if (wait <= 0) {
      clearUnlock()
      return
    }
    expiryTimer = setTimeout(clearUnlock, Math.min(wait, MAX_TIMER_MS))
  }
  token = result.token
  emit()
}

/** React hook: true while the Partner area is unlocked. */
export function usePartnerUnlocked(): boolean {
  return useSyncExternalStore(subscribeUnlock, () => token !== null, () => false)
}

/** Headers for a partner call: the unlock header when unlocked, nothing otherwise. */
export function unlockHeaders(): Record<string, string> {
  return token ? { [UNLOCK_HEADER]: token } : {}
}

/** Runs a partner call with the unlock header; a 423 answer drops the token. */
export async function partnerCall<T>(path: string, options: Parameters<typeof api>[1] = {}): Promise<T> {
  try {
    return await api<T>(path, { ...options, headers: { ...unlockHeaders(), ...(options.headers ?? {}) } })
  } catch (e) {
    if (e instanceof ApiError && e.status === 423) clearUnlock()
    throw e
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now()
      return
    }
    const since = hiddenAt
    hiddenAt = null
    if (since !== null && Date.now() - since > BACKGROUND_LOCK_MS) clearUnlock()
  })
}
subscribeSessionClear(() => clearUnlock())

export const partnerLockApi = {
  status: () => api<{ hasPassword: boolean }>('/partner/lock'),
  set: async (password: string): Promise<UnlockResult> => {
    const r = await api<UnlockResult>('/partner/lock', { method: 'POST', body: { password } })
    setUnlock(r)
    return r
  },
  unlock: async (password: string): Promise<UnlockResult> => {
    const r = await api<UnlockResult>('/partner/lock/unlock', { method: 'POST', body: { password } })
    setUnlock(r)
    return r
  },
  change: async (current: string, next: string): Promise<UnlockResult> => {
    const r = await partnerCall<UnlockResult>('/partner/lock/change', { method: 'POST', body: { current, next } })
    setUnlock(r)
    return r
  },
  reset: async (accountPassword: string, next: string): Promise<UnlockResult> => {
    const r = await api<UnlockResult>('/partner/lock/reset', { method: 'POST', body: { accountPassword, next } })
    setUnlock(r)
    return r
  },
  /** Locks now: asks the server to drop the tokens, and always drops the local one. */
  lock: async (): Promise<void> => {
    try {
      await api<void>('/partner/lock/lock', { method: 'POST', headers: unlockHeaders() })
    } finally {
      clearUnlock()
    }
  },
}

/** Friendly text for a failed lock call, from the server's machine code. */
export function lockErrorMessage(e: unknown, fallback: string): string {
  if (e instanceof ApiError) {
    switch (e.code) {
      case 'wrong_partner_password':
        return 'That Partner password is not right.'
      case 'wrong_account_password':
        return 'That account password is not right.'
      case 'too_many_attempts':
        return 'Too many tries. Please wait about 15 minutes and try again.'
      case 'invalid_password':
        return 'Use 4 to 64 characters.'
      case 'same_as_account_password':
        return 'Choose a different password from the one you use to sign in to the app.'
      case 'partner_password_already_set':
        return 'A Partner password is already set. Enter it to continue.'
      case 'partner_password_not_set':
        return 'Set a Partner password first.'
      default:
        break
    }
    if (e.status === 429) return 'Too many tries. Please wait about 15 minutes and try again.'
    if (e.status === 0) return e.message
    return e.message || fallback
  }
  return e instanceof Error && e.message ? e.message : fallback
}
