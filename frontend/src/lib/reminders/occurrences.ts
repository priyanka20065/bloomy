/**
 * Phase 10 Reminder_Occurrences: pure computation of the reminders due on today's Local_Day.
 *
 * `computeOccurrences` reads only its arguments, so equal inputs give equal output. A Reminder_Type
 * yields nothing unless its Type_Switch in Notification_Prefs is `true` (Requirement 7.4) and its
 * source has a stored setting (Requirement 5.9). Days and times are read in the device time zone
 * through the local-calendar helpers in `../dates` (Requirement 5.10).
 *
 * Sources implemented here: `water` and `bedtime` (profile), `appointments`, `medicines`,
 * `planner`, and `habits`.
 *
 * Exports: ReminderOccurrence, SchedulerData, TYPE_SWITCH, computeOccurrences.
 */
import type { Appointment } from '../appointments'
import { parseLocalDate } from '../careTime'
import { toISO } from '../dates'
import { isDoneOn, isDueOn, type Habit, type HabitLog } from '../habits'
import { expandSchedule, type ISODate, type Medicine } from '../medicines'
import { plannerClientId, weekStartMonday, type PlannerNote } from '../planner'
import { HHMM, type BedtimeReminder, type WaterReminders } from '../profile'
import { reminderKey, TARGET_ROUTE, type ReminderType } from './copy'
import { DEFAULT_PLANNER_TIME, type NotificationPrefs } from './prefs'

export interface ReminderOccurrence {
  type: ReminderType
  /** Local_Day YYYY-MM-DD of the due instant. */
  day: string
  /** Local_Time HH:mm of the due instant. */
  time: string
  /** Reminder_Key; built from the type, a record id or fixed source name, day, and time only. */
  key: string
  /** Target_Route from the fixed mapping. */
  route: string
}

/**
 * In-memory inputs for one computation. Only enabled types are loaded by the scheduler, so every
 * field is optional and an absent field means "no stored setting".
 */
export interface SchedulerData {
  /** Profile slices used by the `water` and `bedtime` sources. */
  profile?: {
    waterReminders?: WaterReminders
    bedtimeReminder?: BedtimeReminder
  }
  /** `appointment` records. */
  appointments?: readonly Appointment[]
  /** `medicine` records. */
  medicines?: readonly Medicine[]
  /** The current Planner_Week's `planner_note` record; a note for another week yields nothing. */
  plannerNote?: PlannerNote | null
  /** `habit` records. */
  habits?: readonly Habit[]
  /** `habit_log` records; only today's logs matter. */
  habitLogs?: readonly HabitLog[]
}

/** The Notification_Prefs key that is the Type_Switch of each Reminder_Type. */
export const TYPE_SWITCH: Readonly<Record<ReminderType, keyof NotificationPrefs>> = Object.freeze({
  appointments: 'appointments',
  medicines: 'medicines',
  planner: 'planner',
  water: 'water',
  bedtime: 'sleep',
  habits: 'habits',
})

const switchOn = (prefs: NotificationPrefs, type: ReminderType): boolean => prefs[TYPE_SWITCH[type]] === true

const pad = (n: number): string => String(n).padStart(2, '0')

/** Minutes after local midnight for a valid HH:mm, else `undefined`. */
function minutesOf(time: unknown): number | undefined {
  if (typeof time !== 'string' || !HHMM.test(time)) return undefined
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))
}

const fmtTime = (min: number): string => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`

/** Local calendar fields of a YYYY-MM-DD Local_Day. */
function dayParts(day: string): [number, number, number] {
  const [y, m, d] = day.split('-').map(Number)
  return [y, m, d]
}

/** Due instant (epoch ms) of a Local_Day + Local_Time in the device time zone. */
function dueMs(day: string, time: string): number {
  const [y, m, d] = dayParts(day)
  const [h, min] = time.split(':').map(Number)
  return new Date(y, m - 1, d, h, min).getTime()
}

/** Local_Day and Local_Time of `offsetMin` minutes after `time` on `day` (negative goes back, across midnight). */
function shift(day: string, time: string, offsetMin: number): { day: string; time: string } {
  const [y, m, d] = dayParts(day)
  const [h, min] = time.split(':').map(Number)
  const at = new Date(y, m - 1, d, h, min + offsetMin)
  return { day: toISO(at), time: `${pad(at.getHours())}:${pad(at.getMinutes())}` }
}

/** Local_Day `n` calendar days after `day`. */
function plusDays(day: string, n: number): string {
  const [y, m, d] = dayParts(day)
  return toISO(new Date(y, m - 1, d + n))
}

function occurrence(type: ReminderType, sourceId: string, day: string, time: string): ReminderOccurrence {
  return { type, day, time, key: reminderKey(type, sourceId, day, time), route: TARGET_ROUTE[type] }
}

/** Water: at `from`, then every `everyMin` minutes up to and including `to`; none when `from >= to` (5.5, 5.6). */
function waterOccurrences(w: WaterReminders | undefined, today: string): ReminderOccurrence[] {
  if (!w || w.enabled !== true) return []
  const from = minutesOf(w.from)
  const to = minutesOf(w.to)
  const every = w.everyMin
  if (from === undefined || to === undefined || from >= to) return []
  if (typeof every !== 'number' || !Number.isInteger(every) || every < 1) return []
  const out: ReminderOccurrence[] = []
  for (let m = from; m <= to; m += every) out.push(occurrence('water', 'water', today, fmtTime(m)))
  return out
}

/**
 * Bedtime: one occurrence per Local_Day, `minutesBefore` minutes before `time` (5.7). When the
 * offset crosses midnight, tomorrow's bedtime is due this evening, so the bedtimes of today and
 * tomorrow are both shifted and only the one whose due Local_Day is today is kept.
 */
function bedtimeOccurrences(b: BedtimeReminder | undefined, today: string): ReminderOccurrence[] {
  if (!b || b.enabled !== true || minutesOf(b.time) === undefined) return []
  const before = b.minutesBefore
  if (typeof before !== 'number' || !Number.isInteger(before) || before < 0) return []
  const out: ReminderOccurrence[] = []
  for (const bedDay of [today, plusDays(today, 1)]) {
    const due = shift(bedDay, b.time, -before)
    if (due.day === today) out.push(occurrence('bedtime', 'bedtime', due.day, due.time))
  }
  return out
}

/** Longest `remindBefore` the appointment form accepts: one week, in minutes. */
const MAX_REMIND_BEFORE = 10080
/** Start Local_Time of an appointment with no time (5.2). */
const UNTIMED_START = '09:00'

/**
 * Appointments: one occurrence per appointment that is not done and has a `remindBefore`, due
 * `remindBefore` minutes before its start (5.1, 5.2). The start may be on a later Local_Day (a
 * 1-day reminder for tomorrow is due today), so only the due Local_Day is compared with today.
 * A time that is not a valid HH:mm counts as no time, matching `appointments.ts`.
 */
function appointmentOccurrences(list: readonly Appointment[] | undefined, today: string): ReminderOccurrence[] {
  if (!list) return []
  const out: ReminderOccurrence[] = []
  for (const a of list) {
    if (!a || typeof a.id !== 'string' || a.done === true) continue
    const before = a.remindBefore
    if (typeof before !== 'number' || !Number.isInteger(before) || before < 0 || before > MAX_REMIND_BEFORE) continue
    if (typeof a.date !== 'string' || parseLocalDate(a.date) === null) continue
    const start = minutesOf(a.time) === undefined ? UNTIMED_START : (a.time as string)
    const due = shift(a.date, start, -before)
    if (due.day === today) out.push(occurrence('appointments', a.id, due.day, due.time))
  }
  return out
}

/**
 * Medicines: each routine time of each active, scheduled medicine due today by its weekdays and
 * Record_Date/endDate schedule bounds (5.3), through `expandSchedule` from `medicines.ts`.
 * As-needed and archived medicines yield nothing. Each medicine is expanded on its own so one
 * malformed record cannot hide the others' reminders.
 */
function medicineOccurrences(list: readonly Medicine[] | undefined, today: string): ReminderOccurrence[] {
  if (!list) return []
  const day = today as ISODate
  const out: ReminderOccurrence[] = []
  for (const m of list) {
    if (!m || typeof m.id !== 'string') continue
    let due: ReturnType<typeof expandSchedule>
    try {
      due = expandSchedule([m], day, day)
    } catch {
      continue
    }
    for (const d of due) {
      if (minutesOf(d.time) !== undefined) out.push(occurrence('medicines', m.id, d.date, d.time))
    }
  }
  return out
}

/** Fixed source name used as the Reminder_Key source id of the one daily planner reminder. */
const PLANNER_SOURCE = 'planner'

/**
 * Planner: one occurrence at the Planner_Reminder_Time while today has at least one block that is
 * not done in the current Planner_Week's note (5.4). The note's week is its Monday `date` (or, when
 * the date is missing, its deterministic `planner-<Monday>` clientId) and must equal the Monday of
 * today's week. Block text is never read.
 */
function plannerOccurrences(note: PlannerNote | null | undefined, plannerTime: unknown, today: string): ReminderOccurrence[] {
  if (!note || typeof note !== 'object' || !Array.isArray(note.blocks)) return []
  const monday = weekStartMonday(today)
  const sameWeek = typeof note.date === 'string' ? note.date === monday : note.clientId === plannerClientId(monday)
  if (!sameWeek) return []
  const undoneToday = note.blocks.some((b) => !!b && typeof b === 'object' && b.date === today && b.done === false)
  if (!undoneToday) return []
  const time = minutesOf(plannerTime) === undefined ? DEFAULT_PLANNER_TIME : (plannerTime as string)
  return [occurrence('planner', PLANNER_SOURCE, today, time)]
}

/**
 * Habits: one occurrence at `reminderTime` for each non-archived habit that is due today by its
 * start day and weekdays (`isDueOn`) and not yet done today (`isDoneOn`: today's `habit_log` count
 * has not reached the daily target) (5.8). A habit without a valid HH:mm `reminderTime` has no
 * stored setting and yields nothing (5.9). Each habit is checked on its own so one malformed record
 * cannot hide the others' reminders. Habit names are never read.
 */
function habitOccurrences(list: readonly Habit[] | undefined, logs: readonly HabitLog[] | undefined, today: string): ReminderOccurrence[] {
  if (!list) return []
  const todayLogs = (logs ?? []).filter((l) => !!l && typeof l === 'object' && l.date === today)
  const out: ReminderOccurrence[] = []
  for (const h of list) {
    if (!h || typeof h.id !== 'string' || h.archived === true) continue
    if (minutesOf(h.reminderTime) === undefined) continue
    let remind: boolean
    try {
      remind = isDueOn(h, today) && !isDoneOn(h, todayLogs, today)
    } catch {
      continue
    }
    if (remind) out.push(occurrence('habits', h.id, today, h.reminderTime as string))
  }
  return out
}

/**
 * Every Reminder_Occurrence due on the Local_Day of `now` for the enabled Reminder_Types, sorted by
 * due instant then Reminder_Key. Never mutates its inputs.
 */
export function computeOccurrences(data: SchedulerData, prefs: NotificationPrefs, now: Date): ReminderOccurrence[] {
  const today = toISO(now)
  const out: ReminderOccurrence[] = []

  if (switchOn(prefs, 'water')) out.push(...waterOccurrences(data.profile?.waterReminders, today))
  if (switchOn(prefs, 'bedtime')) out.push(...bedtimeOccurrences(data.profile?.bedtimeReminder, today))

  if (switchOn(prefs, 'appointments')) out.push(...appointmentOccurrences(data.appointments, today))
  if (switchOn(prefs, 'medicines')) out.push(...medicineOccurrences(data.medicines, today))

  if (switchOn(prefs, 'planner')) out.push(...plannerOccurrences(data.plannerNote, prefs.plannerTime, today))
  if (switchOn(prefs, 'habits')) out.push(...habitOccurrences(data.habits, data.habitLogs, today))

  return out
    .map((o) => ({ o, at: dueMs(o.day, o.time) }))
    .sort((a, b) => a.at - b.at || (a.o.key < b.o.key ? -1 : a.o.key > b.o.key ? 1 : 0))
    .map(({ o }) => o)
}
