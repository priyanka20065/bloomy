// Fixed reminder copy, Target_Route map, and Reminder_Key builder (Phase 10).
// Every string here is fixed Generated_Copy: no User_Entered_Content, no
// diagnosis, prescription, dose, or treatment instruction.

/** The six Reminder_Types. Import this union from here only. */
export type ReminderType = 'appointments' | 'medicines' | 'planner' | 'water' | 'bedtime' | 'habits'

export const REMINDER_TYPES: readonly ReminderType[] = [
  'appointments',
  'medicines',
  'planner',
  'water',
  'bedtime',
  'habits',
]

export interface ReminderCopy {
  title: string
  body: string
}

/** Fixed English title and body per Reminder_Type (Requirements 8.1, 8.2, 8.5). */
export const REMINDER_COPY: Readonly<Record<ReminderType, Readonly<ReminderCopy>>> = Object.freeze({
  appointments: Object.freeze({
    title: 'Upcoming appointment',
    body: 'You have an appointment coming up. Open Bloomly to see it.',
  }),
  medicines: Object.freeze({
    title: 'Routine time',
    body: 'A saved routine time is now. Open Bloomly to see it.',
  }),
  planner: Object.freeze({
    title: 'Your week plan',
    body: 'Today still has open items in your weekly plan.',
  }),
  water: Object.freeze({
    title: 'Water break',
    body: 'Time for a sip of water.',
  }),
  bedtime: Object.freeze({
    title: 'Bedtime soon',
    body: 'Your bedtime is coming up. Time to start winding down.',
  }),
  habits: Object.freeze({
    title: 'Habit check-in',
    body: 'A habit is waiting for today. Open Bloomly to check in.',
  }),
})

/** The only text used while `hidePreviews` is true (Requirement 8.3). */
export const PRIVATE_NOTICE = 'Bloomly has a reminder for you'

/** Fixed Target_Route per Reminder_Type, matching routes in `App.tsx`. */
export const TARGET_ROUTE: Readonly<Record<ReminderType, string>> = Object.freeze({
  appointments: '/life/appointments',
  medicines: '/health/medicines',
  planner: '/life/weekly-planner',
  water: '/nutrition/hydration',
  bedtime: '/health/sleep',
  habits: '/life/habit-garden',
})

/** Route for the partner message push. Not a Reminder_Type: it is never part of a reminder schedule. */
export const PARTNER_ROUTE = '/life/partner'

/** Fixed copy for the partner message push. The message text is never shown. */
export const PARTNER_PUSH_COPY: Readonly<ReminderCopy> = Object.freeze({
  title: 'Bloomly',
  body: 'Your partner sent you a message.',
})

const TARGET_ROUTES: ReadonlySet<string> = new Set([...Object.values(TARGET_ROUTE), PARTNER_ROUTE])

/** True only for an exact Target_Route from the fixed mapping (Requirement 9.4). */
export function isTargetRoute(route: unknown): route is string {
  return typeof route === 'string' && TARGET_ROUTES.has(route)
}

/** True when `value` is one of the six Reminder_Types. */
export function isReminderType(value: unknown): value is ReminderType {
  return typeof value === 'string' && (REMINDER_TYPES as readonly string[]).includes(value)
}

/**
 * Deterministic Reminder_Key built only from its arguments:
 * `bloomly-reminder:<type>:<sourceId>:<day>:<time>`.
 * Callers pass a record id or fixed source name, never user text.
 */
export function reminderKey(type: ReminderType, sourceId: string, day: string, time: string): string {
  return `bloomly-reminder:${type}:${sourceId}:${day}:${time}`
}
