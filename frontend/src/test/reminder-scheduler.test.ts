// Phase 10 Reminder_Scheduler run loop with fake timers: 30 s ticks, visibility checks, 15 min and
// focus reloads, once-per-tab delivery, failed shows, the delivery gate, fresh prefs, start/stop.
// Requirements 4.7, 6.1, 6.2, 6.6, 6.10, 6.11, 7.1, 7.2, 7.3, 7.8, 27.5, 27.6
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Appointment } from '../lib/appointments'
import { reminderKey } from '../lib/reminders/copy'
import { createSchedulerData, type SchedulerLoaders } from '../lib/reminders/data'
import type { NotificationView, ShowResult } from '../lib/reminders/notify'
import { normalizePrefs, type NotificationPrefs } from '../lib/reminders/prefs'
import {
  CHECK_INTERVAL_MS,
  createReminderScheduler,
  RELOAD_INTERVAL_MS,
  type DeliveryGate,
  type ReminderScheduler,
} from '../lib/reminders/scheduler'

const OPEN: DeliveryGate = { permission: 'granted', deviceOn: true }
/** Thursday 2025-06-12 in device local time. */
const at = (h: number, m: number, s = 0) => new Date(2025, 5, 12, h, m, s)

const W = (time: string) => reminderKey('water', 'water', '2025-06-12', time)

let visibility: DocumentVisibilityState = 'visible'
const started: ReminderScheduler[] = []

beforeEach(() => {
  vi.useFakeTimers()
  visibility = 'visible'
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
})

afterEach(() => {
  started.splice(0).forEach((s) => s.stop())
  delete (document as { visibilityState?: unknown }).visibilityState
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** A scheduler over a real Scheduler_Data store with fake loaders and hourly water reminders. */
function setup(opts: { gate?: DeliveryGate; prefs?: Partial<NotificationPrefs>; everyMin?: number; startAt?: Date } = {}) {
  vi.setSystemTime(opts.startAt ?? at(10, 0))
  const loaders = {
    appointments: vi.fn(async () => [{ id: 'a1', date: '2025-06-13' }] as unknown as Appointment[]),
    medicines: vi.fn(async () => []),
    plannerNote: vi.fn(async () => null),
    habits: vi.fn(async () => []),
    habitLogs: vi.fn(async () => []),
  } satisfies SchedulerLoaders
  const data = createSchedulerData(loaders)
  const load = vi.spyOn(data, 'load')
  const clear = vi.spyOn(data, 'clear')
  const state = {
    gate: opts.gate ?? OPEN,
    prefs: normalizePrefs({ water: true, ...opts.prefs }),
  }
  const show = vi.fn(async (_view: NotificationView): Promise<ShowResult> => 'shown')
  const scheduler = createReminderScheduler({
    now: () => new Date(),
    gate: () => state.gate,
    prefs: () => state.prefs,
    profile: () => ({ waterReminders: { enabled: true, from: '08:00', to: '20:00', everyMin: opts.everyMin ?? 60 } }),
    data,
    show,
  })
  const start = async () => {
    started.push(scheduler)
    scheduler.start()
    await vi.advanceTimersByTimeAsync(0)
  }
  return { scheduler, data, loaders, load, clear, state, show, start }
}

const tags = (show: { mock: { calls: [NotificationView][] } }) => show.mock.calls.map(([v]) => v.tag)

describe('createReminderScheduler run loop', () => {
  it('checks at start, then on every 30 s tick', async () => {
    const t = setup({ startAt: at(9, 59, 45) })
    await t.start()
    expect(t.load).toHaveBeenCalledTimes(1)
    expect(t.show).not.toHaveBeenCalled() // 10:00 is not due yet
    await vi.advanceTimersByTimeAsync(15_000) // 10:00:00, no tick yet
    expect(t.show).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS - 15_000) // tick at 10:00:15
    expect(tags(t.show)).toEqual([W('10:00')])
  })

  it('checks when the page becomes visible, not when it becomes hidden', async () => {
    const t = setup({ startAt: at(9, 59, 45) })
    await t.start()
    await vi.advanceTimersByTimeAsync(20_000) // 10:00:05, before the next tick
    visibility = 'hidden'
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
    expect(t.show).not.toHaveBeenCalled()
    visibility = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
    expect(t.show).toHaveBeenCalledTimes(1)
  })

  it('reloads Scheduler_Data every 15 min and on window focus', async () => {
    const t = setup()
    await t.start()
    expect(t.load).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(RELOAD_INTERVAL_MS - 1)
    expect(t.load).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(t.load).toHaveBeenCalledTimes(2)
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(0)
    expect(t.load).toHaveBeenCalledTimes(3)
  })

  it('shows an occurrence once per tab across many ticks', async () => {
    const t = setup()
    await t.start()
    await vi.advanceTimersByTimeAsync(4 * 60_000) // 8 more ticks inside the Fire_Window
    expect(tags(t.show)).toEqual([W('10:00')])
  })

  it('marks a throwing or failed show handled and still shows later occurrences', async () => {
    const t = setup({ everyMin: 1 }) // 09:55 … 10:00 are all inside their Fire_Windows at 10:00
    t.show.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce('failed')
    await t.start()
    const first = tags(t.show)
    expect(first).toEqual(['09:55', '09:56', '09:57', '09:58', '09:59', '10:00'].map(W))
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS)
    expect(tags(t.show)).toEqual(first) // nothing retried
  })

  it.each([
    ['permission not granted', { permission: 'denied', deviceOn: true }],
    ['device switch off', { permission: 'granted', deviceOn: false }],
  ] as const)('stays silent and loads nothing when %s', async (_name, gate) => {
    const t = setup({ gate, prefs: { appointments: true } })
    await t.start()
    await vi.advanceTimersByTimeAsync(3 * CHECK_INTERVAL_MS)
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(0)
    expect(t.show).not.toHaveBeenCalled()
    expect(t.loaders.appointments).not.toHaveBeenCalled()
    expect(t.data.get()).toEqual({})
  })

  it('uses the updated prefs at the next check', async () => {
    const t = setup({ startAt: at(9, 59, 45) })
    await t.start()
    t.state.prefs = normalizePrefs({ water: false })
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS) // tick at 10:00:15
    expect(t.show).not.toHaveBeenCalled()
    t.state.prefs = normalizePrefs({ water: true })
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS) // tick at 10:00:45
    expect(t.show).toHaveBeenCalledTimes(1)
  })

  it('creates one set of timers when started twice', async () => {
    const t = setup()
    await t.start()
    t.scheduler.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(vi.getTimerCount()).toBe(2)
    expect(t.load).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(RELOAD_INTERVAL_MS)
    expect(t.load).toHaveBeenCalledTimes(2)
    expect(t.show).toHaveBeenCalledTimes(1)
  })

  it('stop() clears timers, listeners, data, and handled keys', async () => {
    const t = setup({ prefs: { appointments: true } })
    const removeDoc = vi.spyOn(document, 'removeEventListener')
    const removeWin = vi.spyOn(window, 'removeEventListener')
    await t.start()
    expect(t.show).toHaveBeenCalledTimes(1)
    expect(t.data.get().appointments).toHaveLength(1)

    t.scheduler.stop()
    expect(t.clear).toHaveBeenCalledTimes(1)
    expect(t.data.get()).toEqual({})
    expect(vi.getTimerCount()).toBe(0)
    expect(removeDoc).toHaveBeenCalledWith('visibilitychange', expect.any(Function))
    expect(removeWin).toHaveBeenCalledWith('focus', expect.any(Function))

    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS)
    expect(t.load).toHaveBeenCalledTimes(1)
    expect(t.show).toHaveBeenCalledTimes(1)

    await t.start() // the 10:00 occurrence is still inside its Fire_Window
    expect(tags(t.show)).toEqual([W('10:00'), W('10:00')])
  })
})
