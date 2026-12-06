import { PRIVATE_NOTICE, REMINDER_COPY, reminderKey, TARGET_ROUTE, type ReminderType } from '../lib/reminders/copy'
import {
  APP_ICON,
  buildNotification,
  showNotification,
  type GetRegistration,
  type NotificationView,
} from '../lib/reminders/notify'
import type { ReminderOccurrence } from '../lib/reminders/occurrences'

function occurrence(type: ReminderType, sourceId = 'src-1', day = '2025-03-14', time = '08:30'): ReminderOccurrence {
  return { type, day, time, key: reminderKey(type, sourceId, day, time), route: TARGET_ROUTE[type] }
}

/** Records every constructor call; optionally throws to simulate a browser refusal. */
class FakeNotification {
  static calls: Array<{ title: string; options?: NotificationOptions }> = []
  static throwOnConstruct = false
  constructor(title: string, options?: NotificationOptions) {
    if (FakeNotification.throwOnConstruct) throw new Error('blocked')
    FakeNotification.calls.push({ title, options })
  }
}

/** A registration whose `showNotification` is a spy; `reject` makes it reject. */
function fakeRegistration(reject = false) {
  const showNotificationSpy = vi.fn((_title: string, _options?: NotificationOptions) =>
    reject ? Promise.reject(new Error('sw failed')) : Promise.resolve(),
  )
  const registration = { showNotification: showNotificationSpy } as unknown as ServiceWorkerRegistration
  return { registration, showNotificationSpy, get: (async () => registration) as GetRegistration }
}

const noRegistration: GetRegistration = async () => undefined

beforeEach(() => {
  FakeNotification.calls = []
  FakeNotification.throwOnConstruct = false
  vi.stubGlobal('Notification', FakeNotification)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('buildNotification', () => {
  it('uses the fixed copy, the occurrence key as tag, the App_Icon, and data {type, route}', () => {
    const occ = occurrence('medicines', 'med-42')
    const view = buildNotification(occ, false)
    expect(view).toEqual({
      title: REMINDER_COPY.medicines.title,
      body: REMINDER_COPY.medicines.body,
      tag: occ.key,
      icon: '/icons/icon-192.png',
      data: { type: 'medicines', route: TARGET_ROUTE.medicines },
    })
    expect(APP_ICON).toBe('/icons/icon-192.png')
    expect(Object.keys(view.data).sort()).toEqual(['route', 'type'])
  })

  it('replaces both title and body with the Private_Notice when hidePreviews is on', () => {
    const occ = occurrence('appointments', 'appt-7')
    const view = buildNotification(occ, true)
    expect(view.title).toBe(PRIVATE_NOTICE)
    expect(view.body).toBe(PRIVATE_NOTICE)
    expect(view.tag).toBe(occ.key)
    expect(view.icon).toBe(APP_ICON)
    expect(view.data).toEqual({ type: 'appointments', route: '/life/appointments' })
  })
})

describe('showNotification', () => {
  const view: NotificationView = buildNotification(occurrence('water', 'water'), false)

  it('calls registration.showNotification once with the exact title and options', async () => {
    const { get, showNotificationSpy } = fakeRegistration()
    await expect(showNotification(view, get)).resolves.toBe('shown')
    expect(showNotificationSpy).toHaveBeenCalledTimes(1)
    expect(showNotificationSpy).toHaveBeenCalledWith(REMINDER_COPY.water.title, {
      body: REMINDER_COPY.water.body,
      tag: reminderKey('water', 'water', '2025-03-14', '08:30'),
      icon: '/icons/icon-192.png',
      data: { type: 'water', route: '/nutrition/hydration' },
    })
    expect(FakeNotification.calls).toHaveLength(0)
  })

  it('falls back to the Notification constructor when no registration resolves', async () => {
    await expect(showNotification(view, noRegistration)).resolves.toBe('shown')
    expect(FakeNotification.calls).toEqual([
      {
        title: view.title,
        options: { body: view.body, tag: view.tag, icon: APP_ICON, data: { type: 'water', route: TARGET_ROUTE.water } },
      },
    ])
  })

  it("returns 'failed' when Notification is undefined and there is no registration", async () => {
    vi.stubGlobal('Notification', undefined)
    await expect(showNotification(view, noRegistration)).resolves.toBe('failed')
  })

  it("returns 'failed' without throwing when registration.showNotification rejects", async () => {
    const { get, showNotificationSpy } = fakeRegistration(true)
    await expect(showNotification(view, get)).resolves.toBe('failed')
    expect(showNotificationSpy).toHaveBeenCalledTimes(1)
  })

  it("returns 'failed' without throwing when the Notification constructor throws", async () => {
    FakeNotification.throwOnConstruct = true
    await expect(showNotification(view, noRegistration)).resolves.toBe('failed')
  })

  it("returns 'failed' without throwing when getRegistration rejects", async () => {
    const rejecting: GetRegistration = () => Promise.reject(new Error('no sw'))
    await expect(showNotification(view, rejecting)).resolves.toBe('failed')
    expect(FakeNotification.calls).toHaveLength(0)
  })

  it('shows the Private_Notice for title and body when built with hidePreviews', async () => {
    const hidden = buildNotification(occurrence('bedtime', 'bedtime', '2025-03-14', '22:00'), true)
    const { get, showNotificationSpy } = fakeRegistration()
    await expect(showNotification(hidden, get)).resolves.toBe('shown')
    expect(showNotificationSpy).toHaveBeenCalledWith(PRIVATE_NOTICE, {
      body: PRIVATE_NOTICE,
      tag: 'bloomly-reminder:bedtime:bedtime:2025-03-14:22:00',
      icon: APP_ICON,
      data: { type: 'bedtime', route: '/health/sleep' },
    })
  })
})
