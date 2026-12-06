import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { subscribeSessionClear, useAuth, verifyCurrentPassword } from '../auth'

export type VaultGateStatus = 'locked' | 'verifying' | 'unlocked'

export type VaultLockReason =
  | 'initial'
  | 'manual'
  | 'idle'
  | 'hidden'
  | 'navigation'
  | 'signout'
  | 'expired'

export type ClearVaultPassword = () => void

export const VAULT_UNLOCK_ERROR = 'Incorrect password. Please try again.'

const VAULT_IDLE_TIMEOUT_MS = 5 * 60 * 1000
const VAULT_IDLE_GUARD_MS = 1000

export interface VaultGate {
  status: VaultGateStatus
  error: string | null
  lockReason: VaultLockReason
  /**
   * Reauthenticates the current account without replacing its session token.
   * `clearPassword` lets the owning form remove its input value when the request settles.
   */
  unlock(password: string, clearPassword: ClearVaultPassword): Promise<boolean>
  lock(reason?: VaultLockReason): void
  /** Restarts the five-minute idle deadline while the gate is unlocked. */
  touch(): void
  /** Registers synchronous sensitive-state cleanup. The returned unsubscribe is idempotent. */
  onLock(cleanup: () => void): () => void
}

/**
 * Page-local Private Vault privacy gate. The owning page must mount protected hooks only when
 * `status === 'unlocked'`; no gate state or submitted password is persisted.
 */
export function useVaultGate(): VaultGate {
  const { token, user } = useAuth()
  const [status, setStatus] = useState<VaultGateStatus>('locked')
  const [error, setError] = useState<string | null>(null)
  const [lockReason, setLockReason] = useState<VaultLockReason>('initial')

  const statusRef = useRef<VaultGateStatus>('locked')
  const authRef = useRef({ token, user })
  const activeAuthRef = useRef<{ token: string; userId: string } | null>(null)
  const mountedRef = useRef(true)
  const lockingRef = useRef(false)
  const attemptRef = useRef(0)
  const lockCleanupsRef = useRef(new Set<() => void>())
  const idleDeadlineRef = useRef<number | null>(null)
  const idleTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const idleGuardRef = useRef<ReturnType<typeof setInterval> | null>(null)

  authRef.current = { token, user }

  const clearIdleTimers = useCallback(() => {
    if (idleTimeoutRef.current !== null) {
      clearTimeout(idleTimeoutRef.current)
      idleTimeoutRef.current = null
    }
    if (idleGuardRef.current !== null) {
      clearInterval(idleGuardRef.current)
      idleGuardRef.current = null
    }
    idleDeadlineRef.current = null
  }, [])

  const onLock = useCallback((cleanup: () => void) => {
    lockCleanupsRef.current.add(cleanup)
    let subscribed = true
    return () => {
      if (!subscribed) return
      subscribed = false
      lockCleanupsRef.current.delete(cleanup)
    }
  }, [])

  const lock = useCallback((reason: VaultLockReason = 'manual') => {
    clearIdleTimers()
    if (statusRef.current === 'locked' || lockingRef.current) return

    lockingRef.current = true
    attemptRef.current += 1
    activeAuthRef.current = null
    for (const cleanup of [...lockCleanupsRef.current]) {
      try {
        cleanup()
      } catch {
        // Sensitive cleanup is best-effort per subscriber; one failure must not prevent relocking.
      }
    }

    statusRef.current = 'locked'
    if (mountedRef.current) {
      setError(null)
      setLockReason(reason)
      setStatus('locked')
    }
    lockingRef.current = false
  }, [clearIdleTimers])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      lock('navigation')
      lockCleanupsRef.current.clear()
    }
  }, [lock])

  useEffect(() => {
    if (typeof document === 'undefined') return

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') lock('hidden')
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange)
  }, [lock])

  useEffect(
    () => subscribeSessionClear((reason) => lock(reason)),
    [lock],
  )

  useLayoutEffect(() => {
    const activeAuth = activeAuthRef.current
    if (!activeAuth || statusRef.current === 'locked') return
    if (!token || !user?.id || token !== activeAuth.token || user.id !== activeAuth.userId) {
      lock('signout')
    }
  }, [lock, token, user?.id])

  const resetIdleDeadline = useCallback(() => {
    if (statusRef.current !== 'unlocked' || lockingRef.current) return

    idleDeadlineRef.current = Date.now() + VAULT_IDLE_TIMEOUT_MS
    if (idleTimeoutRef.current !== null) clearTimeout(idleTimeoutRef.current)

    const scheduleTimeout = (delay: number): void => {
      const timeout = setTimeout(() => {
        if (idleTimeoutRef.current !== timeout) return

        const deadline = idleDeadlineRef.current
        if (statusRef.current !== 'unlocked' || deadline === null) {
          idleTimeoutRef.current = null
          return
        }

        const remaining = deadline - Date.now()
        if (remaining > 0) {
          scheduleTimeout(remaining)
          return
        }

        idleTimeoutRef.current = null
        lock('idle')
      }, delay)
      idleTimeoutRef.current = timeout
    }

    scheduleTimeout(VAULT_IDLE_TIMEOUT_MS)

    if (idleGuardRef.current === null) {
      idleGuardRef.current = setInterval(() => {
        if (statusRef.current !== 'unlocked') return
        if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return

        const deadline = idleDeadlineRef.current
        if (deadline !== null && Date.now() >= deadline) lock('idle')
      }, VAULT_IDLE_GUARD_MS)
    }
  }, [lock])

  const unlock = useCallback(async (password: string, clearPassword: ClearVaultPassword): Promise<boolean> => {
    const clearInput = () => {
      try {
        clearPassword()
      } catch {
        // A form callback failure must not expose or change the gate result.
      }
    }

    if (lockingRef.current || statusRef.current === 'verifying') {
      clearInput()
      return false
    }
    if (statusRef.current === 'unlocked') {
      clearInput()
      return true
    }

    const expectedToken = authRef.current.token
    const expectedUser = authRef.current.user
    if (!expectedToken || !expectedUser?.id || !expectedUser.email) {
      if (mountedRef.current) setError(VAULT_UNLOCK_ERROR)
      clearInput()
      return false
    }

    const attempt = attemptRef.current + 1
    attemptRef.current = attempt
    activeAuthRef.current = { token: expectedToken, userId: expectedUser.id }
    statusRef.current = 'verifying'
    setError(null)
    setStatus('verifying')

    try {
      await verifyCurrentPassword(expectedUser.email, password, expectedUser.id)
      if (!mountedRef.current || attemptRef.current !== attempt) return false

      const currentAuth = authRef.current
      if (currentAuth.token !== expectedToken || currentAuth.user?.id !== expectedUser.id) {
        lock('signout')
        return false
      }
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        lock('hidden')
        return false
      }

      statusRef.current = 'unlocked'
      resetIdleDeadline()
      setError(null)
      setStatus('unlocked')
      return true
    } catch {
      if (mountedRef.current && attemptRef.current === attempt) {
        activeAuthRef.current = null
        statusRef.current = 'locked'
        setError(VAULT_UNLOCK_ERROR)
        setStatus('locked')
      }
      return false
    } finally {
      clearInput()
    }
  }, [lock, resetIdleDeadline])

  const touch = useCallback(() => {
    resetIdleDeadline()
  }, [resetIdleDeadline])

  return useMemo(
    () => ({ status, error, lockReason, unlock, lock, touch, onLock }),
    [status, error, lockReason, unlock, lock, touch, onLock],
  )
}
