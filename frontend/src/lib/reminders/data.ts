/**
 * Phase 10 Scheduler_Data: the in-memory source records the Reminder_Scheduler computes from.
 *
 * `load` reads source records only for Reminder_Types whose Type_Switch is `true` (Requirement 7.4)
 * and nothing while Permission_State is not `granted` or the Device_Reminder_Switch is off (7.5).
 * Data lives only in this closure; nothing is written to `localStorage`, `sessionStorage`,
 * IndexedDB, or Cache Storage (7.6). A failing source keeps its last successful value and no error
 * is surfaced (7.7). A disabled type's data is dropped. `clear()` discards everything, and a load
 * still in flight when `clear()` runs is ignored (6.11).
 *
 * Water and bedtime come from the profile the scheduler passes to `computeOccurrences`, so
 * `get()` never carries `profile`.
 */
import type { Appointment, AppointmentFull } from '../appointments'
import { toISO } from '../dates'
import type { Habit, HabitData, HabitLog, HabitLogData } from '../habits'
import { buildMedicine, type ISODate, type Medicine, type MedicineData } from '../medicines'
import { weekStartMonday, type PlannerBlock, type PlannerNote } from '../planner'
import { records, type RecordView } from '../records'
import type { ReminderType } from './copy'
import { TYPE_SWITCH, type SchedulerData } from './occurrences'
import type { NotificationPrefs } from './prefs'
import type { DeliveryGate } from './scheduler'

/** Scheduler_Data held here: every source except the profile slices. */
export type LoadedSchedulerData = Omit<SchedulerData, 'profile'>

/** Source readers; injected so tests can fake them. */
export interface SchedulerLoaders {
  appointments(): Promise<Appointment[]>
  medicines(): Promise<Medicine[]>
  /** The `planner_note` of the Planner_Week starting `weekStart`, or `null`. */
  plannerNote(weekStart: string): Promise<PlannerNote | null>
  habits(): Promise<Habit[]>
  /** `habit_log` records dated `today`. */
  habitLogs(today: string): Promise<HabitLog[]>
}

export interface SchedulerDataStore {
  /** Reloads the enabled sources; resolves to the current data and never rejects. */
  load(prefs: NotificationPrefs, gate: DeliveryGate, now?: Date): Promise<LoadedSchedulerData>
  get(): LoadedSchedulerData
  clear(): void
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const rows = <T>(list: unknown): RecordView<T>[] =>
  Array.isArray(list) ? (list.filter((r) => isObject(r) && typeof r.id === 'string' && isObject(r.data)) as RecordView<T>[]) : []

/** Same view as `useAppointments`. */
const toAppointment = (r: RecordView<AppointmentFull>): Appointment => ({ ...r.data, id: r.id, date: r.date as string })

/** Validated through `buildMedicine`, as the medicine screens do; malformed rows are skipped. */
function toMedicines(list: unknown): Medicine[] {
  const out: Medicine[] = []
  for (const r of rows<MedicineData>(list)) {
    const built = buildMedicine(r.data as Partial<MedicineData>, r.date)
    if ('error' in built) continue
    out.push({ ...built.data, id: r.id, date: r.date as ISODate | null, clientId: r.clientId, createdAt: r.createdAt, updatedAt: r.updatedAt })
  }
  return out
}

/** Same view as `usePlanner`. */
const toNote = (r: RecordView<Record<string, unknown>>): PlannerNote => ({
  ...r.data,
  blocks: Array.isArray(r.data.blocks) ? (r.data.blocks as PlannerBlock[]) : [],
  id: r.id,
  date: r.date,
  clientId: r.clientId,
})

/** Same views as `useHabits`. */
const toHabit = (r: RecordView<HabitData>): Habit => ({ ...r.data, id: r.id, date: r.date, createdAt: r.createdAt })
const toHabitLog = (r: RecordView<HabitLogData>): HabitLog => ({ ...r.data, id: r.id, date: r.date as string })

/** Reads through the authenticated Record API, limited to the Current_User by the JWT. */
export const defaultSchedulerLoaders: SchedulerLoaders = Object.freeze({
  appointments: async () => rows<AppointmentFull>(await records.list('appointment')).map(toAppointment),
  medicines: async () => toMedicines(await records.list('medicine')),
  plannerNote: async (weekStart: string) =>
    rows<Record<string, unknown>>(await records.list('planner_note', { from: weekStart, to: weekStart })).map(toNote)[0] ?? null,
  habits: async () => rows<HabitData>(await records.list('habit')).map(toHabit),
  habitLogs: async (today: string) =>
    rows<HabitLogData>(await records.list('habit_log', { from: today, to: today })).filter((r) => !!r.date).map(toHabitLog),
})

type SourceKey = keyof LoadedSchedulerData

export function createSchedulerData(loaders: SchedulerLoaders = defaultSchedulerLoaders): SchedulerDataStore {
  let data: LoadedSchedulerData = {}
  let generation = 0

  const on = (prefs: NotificationPrefs, type: ReminderType): boolean => prefs[TYPE_SWITCH[type]] === true

  async function load(prefs: NotificationPrefs, gate: DeliveryGate, now: Date = new Date()): Promise<LoadedSchedulerData> {
    if (gate.permission !== 'granted' || gate.deviceOn !== true) return data
    const started = generation
    const today = toISO(now)
    const sources: [SourceKey, ReminderType, () => Promise<unknown>][] = [
      ['appointments', 'appointments', () => loaders.appointments()],
      ['medicines', 'medicines', () => loaders.medicines()],
      ['plannerNote', 'planner', () => loaders.plannerNote(weekStartMonday(today))],
      ['habits', 'habits', () => loaders.habits()],
      ['habitLogs', 'habits', () => loaders.habitLogs(today)],
    ]
    const enabled = sources.filter(([, type]) => on(prefs, type))
    const results = await Promise.allSettled(enabled.map(([, , read]) => read()))
    if (started !== generation) return data // cleared while loading

    const next: Record<string, unknown> = {}
    enabled.forEach(([key], i) => {
      const result = results[i]
      if (result.status === 'fulfilled') next[key] = result.value
      else if (data[key] !== undefined) next[key] = data[key] // keep the last successful value
    })
    data = next as LoadedSchedulerData
    return data
  }

  return {
    load: (prefs, gate, now) => load(prefs, gate, now).catch(() => data),
    get: () => data,
    clear: () => {
      generation += 1
      data = {}
    },
  }
}
