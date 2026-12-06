// Browser notification Permission_State for Device_Reminders (Phase 10).
// `requestPermission` is the only caller of `Notification.requestPermission` and is invoked only
// from the `Turn on reminders` control; nothing here runs at import time (Requirements 4.1, 4.6).
import type { PermissionState } from './scheduler'

export type { PermissionState }

function supported(): boolean {
  return typeof window !== 'undefined' && typeof Notification !== 'undefined'
}

function toState(value: unknown): PermissionState | null {
  return value === 'granted' || value === 'denied' || value === 'default' ? value : null
}

/** Current Permission_State; `unsupported` outside a window or without the Notification API. */
export function permissionState(): PermissionState {
  if (!supported()) return 'unsupported'
  try {
    return toState(Notification.permission) ?? 'default'
  } catch {
    return 'unsupported'
  }
}

/**
 * Asks the browser for notification permission. Supports both the promise form and the legacy
 * callback form, resolves to the resulting Permission_State, and never rejects: any error maps
 * to the current state.
 */
export function requestPermission(): Promise<PermissionState> {
  if (!supported()) return Promise.resolve('unsupported')
  return new Promise<PermissionState>((resolve) => {
    let settled = false
    const finish = (value: unknown) => {
      if (settled) return
      settled = true
      resolve(toState(value) ?? permissionState())
    }
    try {
      const result: unknown = Notification.requestPermission(finish)
      if (result && typeof (result as Promise<unknown>).then === 'function') {
        ;(result as Promise<unknown>).then(finish, () => finish(null))
      }
    } catch {
      finish(null)
    }
  })
}
