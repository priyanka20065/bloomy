// Device_Reminder_Switch (Requirements 2.5, 4.2, 4.3, 4.5): whether the user turned reminders on
// for this device. It is the only reminder value stored on the device: one localStorage key holding
// `'true'` or `'false'`, never user data. Nothing runs at import time.

export const DEVICE_REMINDER_KEY = 'bloomly.reminders.device'

type Listener = (on: boolean) => void
const listeners = new Set<Listener>()

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** True only when the stored value is exactly `'true'`; missing, invalid, or unreadable storage is off. */
export function deviceReminderOn(): boolean {
  try {
    return storage()?.getItem(DEVICE_REMINDER_KEY) === 'true'
  } catch {
    return false
  }
}

/** Stores the switch and notifies same-tab subscribers. A storage failure leaves the switch unchanged. */
export function setDeviceReminderOn(on: boolean): void {
  try {
    storage()?.setItem(DEVICE_REMINDER_KEY, on ? 'true' : 'false')
  } catch {
    // Quota or privacy-mode failure: the read path reports the stored (or default off) value.
  }
  const current = deviceReminderOn()
  for (const listener of [...listeners]) listener(current)
}

/**
 * Calls `listener` with the current switch value after a write in this tab or a change from another
 * tab (`storage` event for this key, or a full `localStorage.clear()`). Returns an unsubscribe function.
 */
export function onDeviceReminderChange(listener: Listener): () => void {
  listeners.add(listener)
  const onStorage = (e: StorageEvent) => {
    if (e.key === DEVICE_REMINDER_KEY || e.key === null) listener(deviceReminderOn())
  }
  const win = typeof window === 'undefined' ? null : window
  win?.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    win?.removeEventListener('storage', onStorage)
  }
}
