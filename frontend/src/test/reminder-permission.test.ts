// Permission_State and Device_Reminder_Switch helpers (Requirements 2.5, 4.1, 4.6, 27.7).
import { permissionState, requestPermission } from '../lib/reminders/permission'
import {
  DEVICE_REMINDER_KEY,
  deviceReminderOn,
  onDeviceReminderChange,
  setDeviceReminderOn,
} from '../lib/reminders/device'

/** A stand-in Notification API with a fixed `permission` and a configurable `requestPermission`. */
function stubNotification(permission: unknown, request: (...args: unknown[]) => unknown = () => Promise.resolve(permission)) {
  const requestSpy = vi.fn(request)
  vi.stubGlobal('Notification', { permission, requestPermission: requestSpy })
  return requestSpy
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('permissionState', () => {
  it('reports each browser Permission_State and maps an unexpected value to default', () => {
    for (const value of ['granted', 'denied', 'default'] as const) {
      stubNotification(value)
      expect(permissionState()).toBe(value)
    }
    stubNotification('prompt')
    expect(permissionState()).toBe('default')
  })

  it('reports unsupported when the Notification API is missing', () => {
    vi.stubGlobal('Notification', undefined)
    expect(permissionState()).toBe('unsupported')
  })
})

describe('requestPermission', () => {
  it('resolves each value from the promise form', async () => {
    for (const value of ['granted', 'denied', 'default'] as const) {
      const spy = stubNotification('default', () => Promise.resolve(value))
      await expect(requestPermission()).resolves.toBe(value)
      expect(spy).toHaveBeenCalledTimes(1)
    }
  })

  it('resolves each value from the legacy callback form', async () => {
    for (const value of ['granted', 'denied', 'default'] as const) {
      stubNotification('default', (cb) => {
        ;(cb as (v: string) => void)(value)
        return undefined
      })
      await expect(requestPermission()).resolves.toBe(value)
    }
  })

  it('falls back to the current state when the request rejects or throws', async () => {
    stubNotification('denied', () => Promise.reject(new Error('blocked')))
    await expect(requestPermission()).resolves.toBe('denied')
    stubNotification('default', () => {
      throw new Error('not allowed')
    })
    await expect(requestPermission()).resolves.toBe('default')
  })

  it('resolves unsupported without calling anything when unsupported', async () => {
    vi.stubGlobal('Notification', undefined)
    await expect(requestPermission()).resolves.toBe('unsupported')
    // Outside a window the API counts as unsupported even if a Notification global exists.
    const spy = stubNotification('granted')
    vi.stubGlobal('window', undefined)
    await expect(requestPermission()).resolves.toBe('unsupported')
    expect(spy).not.toHaveBeenCalled()
  })

  it('never asks for permission at import time', async () => {
    vi.resetModules()
    const spy = stubNotification('default')
    await import('../lib/reminders/permission')
    await import('../lib/reminders/device')
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('device reminder switch', () => {
  it('uses the expected key and defaults to off', () => {
    expect(DEVICE_REMINDER_KEY).toBe('bloomly.reminders.device')
    expect(deviceReminderOn()).toBe(false)
  })

  it('reads an invalid stored value as off', () => {
    for (const value of ['yes', '1', 'TRUE', '']) {
      localStorage.setItem(DEVICE_REMINDER_KEY, value)
      expect(deviceReminderOn()).toBe(false)
    }
  })

  it('writes only its one key', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    setDeviceReminderOn(true)
    expect(deviceReminderOn()).toBe(true)
    setDeviceReminderOn(false)
    expect(deviceReminderOn()).toBe(false)
    expect(setItem.mock.calls).toEqual([
      [DEVICE_REMINDER_KEY, 'true'],
      [DEVICE_REMINDER_KEY, 'false'],
    ])
    expect(Object.keys(localStorage)).toEqual([DEVICE_REMINDER_KEY])
  })

  it('tolerates a throwing localStorage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    const listener = vi.fn()
    const off = onDeviceReminderChange(listener)
    expect(() => setDeviceReminderOn(true)).not.toThrow()
    expect(deviceReminderOn()).toBe(false)
    expect(listener).toHaveBeenCalledWith(false)
    off()
  })

  it('notifies on same-tab writes and storage events for the key, until unsubscribed', () => {
    const listener = vi.fn()
    const off = onDeviceReminderChange(listener)

    setDeviceReminderOn(true)
    expect(listener).toHaveBeenLastCalledWith(true)

    localStorage.setItem(DEVICE_REMINDER_KEY, 'false')
    window.dispatchEvent(new StorageEvent('storage', { key: DEVICE_REMINDER_KEY }))
    expect(listener).toHaveBeenLastCalledWith(false)
    expect(listener).toHaveBeenCalledTimes(2)

    window.dispatchEvent(new StorageEvent('storage', { key: 'some.other.key' }))
    expect(listener).toHaveBeenCalledTimes(2)

    off()
    setDeviceReminderOn(true)
    window.dispatchEvent(new StorageEvent('storage', { key: DEVICE_REMINDER_KEY }))
    expect(listener).toHaveBeenCalledTimes(2)
  })
})
