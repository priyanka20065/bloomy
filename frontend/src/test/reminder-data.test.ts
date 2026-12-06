// Phase 10 Scheduler_Data loader: enabled-only reads, delivery gate, silent failures, in-memory only.
// Requirements 7.4, 7.5, 7.6, 7.7, 27.9
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Appointment } from '../lib/appointments'
import type { Habit, HabitLog } from '../lib/habits'
import type { Medicine } from '../lib/medicines'
import type { PlannerNote } from '../lib/planner'
import { createSchedulerData, defaultSchedulerLoaders, type SchedulerLoaders } from '../lib/reminders/data'
import { normalizePrefs } from '../lib/reminders/prefs'
import type { DeliveryGate, PermissionState } from '../lib/reminders/scheduler'

/** Thursday 2025-06-12 10:00 local; its Planner_Week starts Monday 2025-06-09. */
const NOW = new Date(2025, 5, 12, 10, 0)
const TODAY = '2025-06-12'
const MONDAY = '2025-06-09'
const OPEN: DeliveryGate = { permission: 'granted', deviceOn: true }
const ALL_ON = normalizePrefs({ appointments: true, medicines: true, planner: true, habits: true })

const appt = (id: string) => [{ id, date: TODAY }] as unknown as Appointment[]
const med = (id: string) => [{ id }] as unknown as Medicine[]
const note = (id: string) => ({ id, blocks: [] }) as unknown as PlannerNote
const habit = (id: string) => [{ id }] as unknown as Habit[]
const log = (id: string) => [{ id, date: TODAY }] as unknown as HabitLog[]

function fakeLoaders(tag = 'a') {
  return {
    appointments: vi.fn(async () => appt(tag)),
    medicines: vi.fn(async () => med(tag)),
    plannerNote: vi.fn(async (_weekStart: string) => note(tag)),
    habits: vi.fn(async () => habit(tag)),
    habitLogs: vi.fn(async (_today: string) => log(tag)),
  } satisfies SchedulerLoaders
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('createSchedulerData', () => {
  it.each([
    ['appointments', ['appointments']],
    ['medicines', ['medicines']],
    ['planner', ['plannerNote']],
    ['habits', ['habits', 'habitLogs']],
  ] as const)('with only %s on, calls only its loaders', async (type, expected) => {
    const loaders = fakeLoaders()
    const store = createSchedulerData(loaders)
    const data = await store.load(normalizePrefs({ [type]: true }), OPEN, NOW)
    for (const [name, fn] of Object.entries(loaders)) {
      expect(fn, name).toHaveBeenCalledTimes((expected as readonly string[]).includes(name) ? 1 : 0)
    }
    expect(Object.keys(data).sort()).toEqual([...expected].sort())
    if (type === 'planner') expect(loaders.plannerNote).toHaveBeenCalledWith(MONDAY)
    if (type === 'habits') expect(loaders.habitLogs).toHaveBeenCalledWith(TODAY)
  })

  it('requests nothing while permission is not granted or the device switch is off', async () => {
    const gates: DeliveryGate[] = [
      ...(['denied', 'default', 'unsupported'] as PermissionState[]).map((permission) => ({ permission, deviceOn: true })),
      { permission: 'granted', deviceOn: false },
    ]
    for (const gate of gates) {
      const loaders = fakeLoaders()
      const store = createSchedulerData(loaders)
      expect(await store.load(ALL_ON, gate, NOW)).toEqual({})
      for (const fn of Object.values(loaders)) expect(fn).not.toHaveBeenCalled()
    }
  })

  it('keeps the last successful value of a failing source and resolves without error', async () => {
    const loaders = fakeLoaders('a')
    const store = createSchedulerData(loaders)
    await store.load(ALL_ON, OPEN, NOW)
    loaders.appointments.mockRejectedValueOnce(new Error('offline'))
    loaders.habitLogs.mockRejectedValueOnce(new Error('offline'))
    loaders.medicines.mockResolvedValueOnce(med('b'))
    loaders.plannerNote.mockResolvedValueOnce(note('b'))
    const data = await store.load(ALL_ON, OPEN, NOW)
    expect(data.appointments).toEqual(appt('a'))
    expect(data.habitLogs).toEqual(log('a'))
    expect(data.medicines).toEqual(med('b'))
    expect(data.plannerNote).toEqual(note('b'))
    expect(store.get()).toBe(data)
  })

  it('leaves a source absent when its first load fails', async () => {
    const loaders = fakeLoaders()
    loaders.medicines.mockRejectedValueOnce(new Error('500'))
    const data = await createSchedulerData(loaders).load(ALL_ON, OPEN, NOW)
    expect(data.medicines).toBeUndefined()
    expect(data.appointments).toEqual(appt('a'))
  })

  it("drops a type's data after its switch is turned off", async () => {
    const store = createSchedulerData(fakeLoaders())
    await store.load(ALL_ON, OPEN, NOW)
    const data = await store.load(normalizePrefs({ appointments: true, medicines: true, planner: true }), OPEN, NOW)
    expect(data.habits).toBeUndefined()
    expect(data.habitLogs).toBeUndefined()
    expect(data.appointments).toEqual(appt('a'))
  })

  it('clear() discards data and a load in flight during clear() does not restore it', async () => {
    const loaders = fakeLoaders()
    const store = createSchedulerData(loaders)
    await store.load(ALL_ON, OPEN, NOW)
    store.clear()
    expect(store.get()).toEqual({})

    let release!: () => void
    loaders.appointments.mockImplementationOnce(() => new Promise((r) => (release = () => r(appt('late')))))
    const pending = store.load(ALL_ON, OPEN, NOW)
    store.clear()
    release()
    expect(await pending).toEqual({})
    expect(store.get()).toEqual({})
  })

  it('writes nothing to browser storage', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const idbOpen = vi.fn()
    const cacheOpen = vi.fn()
    vi.stubGlobal('indexedDB', { open: idbOpen })
    vi.stubGlobal('caches', { open: cacheOpen })
    const loaders = fakeLoaders()
    loaders.medicines.mockRejectedValueOnce(new Error('offline'))
    const store = createSchedulerData(loaders)
    await store.load(ALL_ON, OPEN, NOW)
    await store.load(ALL_ON, OPEN, NOW)
    store.clear()
    expect(setItem).not.toHaveBeenCalled()
    expect(idbOpen).not.toHaveBeenCalled()
    expect(cacheOpen).not.toHaveBeenCalled()
  })
})

describe('defaultSchedulerLoaders', () => {
  it('lists the documented record types and ranges through the Record API', async () => {
    const urls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        urls.push(url)
        return { status: 200, ok: true, text: async () => '[]' }
      }),
    )
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const data = await createSchedulerData(defaultSchedulerLoaders).load(ALL_ON, OPEN, NOW)

    expect(urls).toHaveLength(5)
    expect(urls).toContain('/api/records/appointment')
    expect(urls).toContain('/api/records/medicine')
    expect(urls).toContain(`/api/records/planner_note?from=${MONDAY}&to=${MONDAY}`)
    expect(urls).toContain('/api/records/habit')
    expect(urls).toContain(`/api/records/habit_log?from=${TODAY}&to=${TODAY}`)
    expect(data).toEqual({ appointments: [], medicines: [], plannerNote: null, habits: [], habitLogs: [] })
    expect(setItem).not.toHaveBeenCalled()
  })
})
