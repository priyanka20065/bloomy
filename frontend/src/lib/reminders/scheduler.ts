/**
 * Phase 10 Reminder_Scheduler: the pure delivery decision for one Reminder_Occurrence.
 *
 * `fireDecision` reads only its arguments. Checks run in this order and the first match wins:
 *   1. `skip-handled` — the Reminder_Key was already shown in this tab (Requirement 6.6).
 *   2. `skip-gate`    — Permission_State is not `granted`, the Device_Reminder_Switch is off, or the
 *                       occurrence's Type_Switch in Notification_Prefs is off (Requirement 4.7).
 *   3. `not-due`      — `now` is before the due instant.
 *   4. `skip-late`    — `now` is after the Fire_Window `[due, due + 5 min]` (Requirement 6.4).
 *   5. `skip-quiet`   — the current Local_Time is inside Quiet_Hours; never deferred (Requirement 6.5).
 *   6. `show`         — inside the Fire_Window, both ends inclusive (Requirement 6.3).
 * `not-due` precedes the quiet check so an occurrence that becomes due after Quiet_Hours end can
 * still be shown in its own Fire_Window.
 *
 * `createReminderScheduler` is the run loop: it checks every 30 s and when the page becomes visible,
 * and reloads Scheduler_Data at start, every 15 min, and on window focus (Requirements 6.1, 6.2,
 * 7.1–7.3).
 */
import { HHMM } from '../profile'
import type { SchedulerDataStore } from './data'
import { buildNotification, type NotificationView, type ShowResult } from './notify'
import { computeOccurrences, TYPE_SWITCH, type ReminderOccurrence, type SchedulerData } from './occurrences'
import type { NotificationPrefs } from './prefs'

export type PermissionState = 'granted' | 'denied' | 'default' | 'unsupported'

/** Device-level delivery conditions; the Type_Switch is read from Notification_Prefs. */
export interface DeliveryGate {
  permission: PermissionState
  deviceOn: boolean
}

export type FireDecision = 'show' | 'not-due' | 'skip-late' | 'skip-quiet' | 'skip-gate' | 'skip-handled'

/** Length of the Fire_Window after the due instant. */
export const FIRE_WINDOW_MS = 5 * 60 * 1000

/** Minutes after local midnight for a valid HH:mm, else `undefined`. */
function minutesOf(time: unknown): number | undefined {
  if (typeof time !== 'string' || !HHMM.test(time)) return undefined
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))
}

/**
 * Whether `now` (a Local_Time HH:mm, or a Date read in device local time) is inside Quiet_Hours
 * `[quietStart, quietEnd)`. Wraps past midnight when `quietStart` is later than `quietEnd`.
 * `false` when either bound is absent or invalid, when they are equal, or when `now` is invalid.
 */
export function inQuietHours(now: string | Date, quietStart?: string, quietEnd?: string): boolean {
  const start = minutesOf(quietStart)
  const end = minutesOf(quietEnd)
  if (start === undefined || end === undefined || start === end) return false
  const at = now instanceof Date ? now.getHours() * 60 + now.getMinutes() : minutesOf(now)
  if (at === undefined || Number.isNaN(at)) return false
  return start < end ? at >= start && at < end : at >= start || at < end
}

/** Due instant (epoch ms) of the occurrence's Local_Day + Local_Time in the device time zone. */
function dueMs(o: ReminderOccurrence): number {
  const [y, m, d] = o.day.split('-').map(Number)
  const [h, min] = o.time.split(':').map(Number)
  return new Date(y, m - 1, d, h, min).getTime()
}

/** The delivery decision for one occurrence at `now`; see the module comment for the order. */
export function fireDecision(
  o: ReminderOccurrence,
  now: Date,
  gate: DeliveryGate,
  prefs: NotificationPrefs,
  handled: ReadonlySet<string>,
): FireDecision {
  if (handled.has(o.key)) return 'skip-handled'
  if (gate.permission !== 'granted' || gate.deviceOn !== true || prefs[TYPE_SWITCH[o.type]] !== true) {
    return 'skip-gate'
  }
  const due = dueMs(o)
  const at = now.getTime()
  if (Number.isNaN(due) || Number.isNaN(at)) return 'not-due'
  if (at < due) return 'not-due'
  if (at > due + FIRE_WINDOW_MS) return 'skip-late'
  if (inQuietHours(now, prefs.quietStart, prefs.quietEnd)) return 'skip-quiet'
  return 'show'
}

/** Interval between due checks. */
export const CHECK_INTERVAL_MS = 30 * 1000
/** Interval between Scheduler_Data reloads. */
export const RELOAD_INTERVAL_MS = 15 * 60 * 1000

/** Inputs of the run loop; getters are read fresh on every check or reload (Requirement 7.8). */
export interface ReminderSchedulerDeps {
  now: () => Date
  gate: () => DeliveryGate
  prefs: () => NotificationPrefs
  profile: () => SchedulerData['profile']
  data: SchedulerDataStore
  show: (view: NotificationView) => Promise<ShowResult>
  /** Called after each Scheduler_Data reload finishes while the scheduler is still running. */
  onLoaded?: () => void
}

export interface ReminderScheduler {
  /** Starts checking and reloading. A second call while running is a no-op. */
  start(): void
  /** Stops checking, removes listeners, and discards Scheduler_Data and handled keys. Idempotent. */
  stop(): void
  /** Runs one check now; resolves when it finishes. A call during a running check is skipped. */
  check(): Promise<void>
  /** Reloads Scheduler_Data now. */
  reload(): Promise<void>
}

export function createReminderScheduler(deps: ReminderSchedulerDeps): ReminderScheduler {
  let running = false
  let session = 0 // bumped by stop(); work started in an earlier session is discarded
  let checking = false
  let handled = new Set<string>()
  let checkTimer: ReturnType<typeof setInterval> | undefined
  let reloadTimer: ReturnType<typeof setInterval> | undefined

  async function reload(): Promise<void> {
    if (!running) return
    const mine = session
    try {
      await deps.data.load(deps.prefs(), deps.gate(), deps.now())
    } catch {
      // load never rejects by contract; stay silent regardless (Requirement 7.7)
    }
    if (mine !== session || !running) return
    try {
      deps.onLoaded?.()
    } catch {
      // a failing observer never affects reminders
    }
  }

  async function check(): Promise<void> {
    if (!running || checking) return
    checking = true
    const mine = session
    const seen = handled
    try {
      const prefs = deps.prefs()
      const gate = deps.gate()
      const now = deps.now()
      const occurrences = computeOccurrences({ ...deps.data.get(), profile: deps.profile() }, prefs, now)
      for (const o of occurrences) {
        if (mine !== session) return
        if (fireDecision(o, now, gate, prefs, seen) !== 'show') continue
        seen.add(o.key) // handled per tab whatever the show result (Requirements 6.6, 6.10)
        try {
          await deps.show(buildNotification(o, prefs.hidePreviews))
        } catch {
          // a failed show still counts as handled; continue with later occurrences
        }
      }
    } catch {
      // a bad input skips this check; the next tick retries
    } finally {
      if (mine === session) checking = false
    }
  }

  const onVisibility = () => {
    if (document.visibilityState === 'visible') void check()
  }
  const onFocus = () => void reload()

  return {
    start() {
      if (running) return
      running = true
      checkTimer = setInterval(() => void check(), CHECK_INTERVAL_MS)
      reloadTimer = setInterval(() => void reload(), RELOAD_INTERVAL_MS)
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility)
      if (typeof window !== 'undefined') window.addEventListener('focus', onFocus)
      void reload().then(check) // first check as soon as the initial data is in
    },
    stop() {
      if (checkTimer !== undefined) clearInterval(checkTimer)
      if (reloadTimer !== undefined) clearInterval(reloadTimer)
      checkTimer = reloadTimer = undefined
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility)
      if (typeof window !== 'undefined') window.removeEventListener('focus', onFocus)
      deps.data.clear()
      running = false
      session += 1
      checking = false
      handled = new Set()
    },
    check,
    reload,
  }
}
