/**
 * Phase 10 Notification_Prefs: the profile `notifications` object with the reminder keys added.
 * Parsing is total and defensive. Existing keys keep the defaults from `parseProfile` in
 * `src/lib/profile.ts`; unknown keys are carried along so a save round-trip loses nothing.
 */
import { HHMM, NOTIFICATION_KEYS } from '../profile'

export interface NotificationPrefs {
  water: boolean
  meals: boolean
  period: boolean
  medicines: boolean
  tasks: boolean
  sleep: boolean
  mood: boolean
  selfCare: boolean
  appointments: boolean
  planner: boolean
  habits: boolean
  /** Local_Time HH:mm, default 08:00. */
  plannerTime: string
  quietStart?: string
  quietEnd?: string
  hidePreviews: boolean
}

/** Reminder type switches added in Phase 10. Absent or non-boolean values read as `false`. */
export const REMINDER_KEYS = ['appointments', 'planner', 'habits'] as const

export const DEFAULT_PLANNER_TIME = '08:00'

const KNOWN_KEYS: ReadonlySet<string> = new Set([
  ...NOTIFICATION_KEYS,
  ...REMINDER_KEYS,
  'plannerTime',
  'quietStart',
  'quietEnd',
  'hidePreviews',
])

const OPTIONAL_KEYS: ReadonlySet<string> = new Set(['quietStart', 'quietEnd'])

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const bool = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined)
const hhmm = (v: unknown): string | undefined => (typeof v === 'string' && HHMM.test(v) ? v : undefined)

/**
 * Reads an arbitrary JSON `notifications` value into a complete NotificationPrefs.
 * - `water` … `selfCare`, `appointments`, `planner`, `habits`: boolean, otherwise `false`.
 * - `hidePreviews`: boolean, otherwise `true` (existing default).
 * - `quietStart` / `quietEnd`: kept only when a valid HH:mm, otherwise omitted.
 * - `plannerTime`: a valid HH:mm (00:00–23:59), otherwise `08:00`.
 * - Any other key is preserved unchanged.
 */
export function normalizePrefs(raw: unknown): NotificationPrefs {
  const src = isObj(raw) ? raw : {}
  const out = { hidePreviews: bool(src.hidePreviews) ?? true } as NotificationPrefs
  // Unknown keys are copied as own data properties; plain assignment would turn a `__proto__` key
  // into a prototype change (or drop it) instead of preserving it.
  for (const [k, v] of Object.entries(src)) {
    if (!KNOWN_KEYS.has(k)) Object.defineProperty(out, k, { value: v, enumerable: true, writable: true, configurable: true })
  }
  for (const k of NOTIFICATION_KEYS) out[k] = bool(src[k]) ?? false
  for (const k of REMINDER_KEYS) out[k] = bool(src[k]) ?? false
  out.plannerTime = hhmm(src.plannerTime) ?? DEFAULT_PLANNER_TIME
  const quietStart = hhmm(src.quietStart)
  const quietEnd = hhmm(src.quietEnd)
  if (quietStart !== undefined) out.quietStart = quietStart
  if (quietEnd !== undefined) out.quietEnd = quietEnd
  return out
}

/**
 * Returns a new, complete NotificationPrefs equal to `prefs` except for the keys in `change`.
 * The input is never mutated. An `undefined` value clears an optional key (`quietStart`,
 * `quietEnd`) and is ignored for required keys, so the result always stays complete.
 */
export function withChange(prefs: NotificationPrefs, change: Partial<NotificationPrefs>): NotificationPrefs {
  const out: Record<string, unknown> = { ...prefs }
  for (const [k, v] of Object.entries(change)) {
    if (v !== undefined) out[k] = v
    else if (OPTIONAL_KEYS.has(k)) delete out[k]
  }
  return out as unknown as NotificationPrefs
}
