/**
 * Appointments (Phase 7): pure helpers on top of the Phase 4 appointment record. Nothing here gives medical advice.
 *
 * Exports: APPT_KINDS, ApptKind, REMIND_OPTIONS, APPT_LIMITS, AppointmentFull, Appointment, buildAppointment, splitUpcoming,
 * nextAppointment, countdownLabel, toICS, icsFileName.
 */
import { daysBetween, friendlyDate, parseISO, toISO } from './dates'
import type { AppointmentData as BaseAppointmentData } from './wellness'

export type ApptKind = 'doctor' | 'dentist' | 'therapy' | 'lab_test' | 'scan' | 'vaccination' | 'checkup' | 'other'

export const APPT_KINDS: readonly { id: ApptKind; label: string; icon: string }[] = [
  { id: 'doctor', label: 'Doctor', icon: 'stethoscope' },
  { id: 'dentist', label: 'Dentist', icon: 'dentistry' },
  { id: 'therapy', label: 'Therapy', icon: 'psychology' },
  { id: 'lab_test', label: 'Lab test', icon: 'biotech' },
  { id: 'scan', label: 'Scan', icon: 'radiology' },
  { id: 'vaccination', label: 'Vaccination', icon: 'vaccines' },
  { id: 'checkup', label: 'Check-up', icon: 'health_and_safety' },
  { id: 'other', label: 'Other', icon: 'event' },
]

export const REMIND_OPTIONS: readonly { minutes: number; label: string }[] = [
  { minutes: 0, label: 'At the time' },
  { minutes: 15, label: '15 minutes before' },
  { minutes: 30, label: '30 minutes before' },
  { minutes: 60, label: '1 hour before' },
  { minutes: 120, label: '2 hours before' },
  { minutes: 1440, label: '1 day before' },
  { minutes: 2880, label: '2 days before' },
  { minutes: 10080, label: '1 week before' },
]

export const APPT_LIMITS = { doctor: 120, place: 200, reason: 500, notes: 2000, questions: 20, question: 200 } as const

export interface AppointmentFull extends BaseAppointmentData {
  kind?: ApptKind
  durationMin?: number
  remindBefore?: number
  questions?: string[]
  notes?: string
  phone?: string
}
export interface Appointment extends AppointmentFull {
  id: string
  date: string
}

const KNOWN = new Set(['doctor', 'time', 'place', 'reason', 'hub', 'done', 'kind', 'durationMin', 'remindBefore', 'questions', 'notes', 'phone'])
const HUBS = ['pcos', 'liver', 'general']
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/
const PHONE_RE = /^[+0-9() .-]{3,30}$/
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v.trim() : undefined)

/** Validates and cleans form input. Unknown keys are kept so nothing written by another screen is lost. */
export function buildAppointment(input: Partial<AppointmentFull>, date: string): { data: AppointmentFull; date: string } | { error: string } {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || toISO(parseISO(date)) !== date) return { error: 'Pick a date' }
  const extras: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(input)) if (!KNOWN.has(k) && v !== undefined) extras[k] = v
  const doctor = str(input.doctor) ?? ''
  if (!doctor) return { error: 'Add who the appointment is with' }
  if (doctor.length > APPT_LIMITS.doctor) return { error: `Keep the name to ${APPT_LIMITS.doctor} characters or fewer` }
  const data: AppointmentFull = { ...extras, doctor }

  const time = str(input.time)
  if (time) {
    if (!TIME_RE.test(time)) return { error: 'Use a time like 09:30' }
    data.time = time
  }
  for (const k of ['place', 'reason', 'notes'] as const) {
    const v = str(input[k])
    if (!v) continue
    if (v.length > APPT_LIMITS[k]) return { error: `Keep ${k === 'place' ? 'the place' : k === 'reason' ? 'the reason' : 'the notes'} to ${APPT_LIMITS[k]} characters or fewer` }
    data[k] = v
  }
  if (Array.isArray(input.questions)) {
    const qs = input.questions.map((q) => (typeof q === 'string' ? q.trim() : '')).filter(Boolean)
    if (qs.some((q) => q.length > APPT_LIMITS.question)) return { error: 'Questions can be at most 200 characters each' }
    if (qs.length) data.questions = qs.slice(0, APPT_LIMITS.questions)
  }
  if (input.durationMin != null) {
    const n = input.durationMin
    if (!Number.isInteger(n) || n < 5 || n > 600) return { error: 'Length must be a whole number of minutes from 5 to 600' }
    data.durationMin = n
  }
  if (input.remindBefore != null) {
    const n = input.remindBefore
    if (!Number.isInteger(n) || n < 0 || n > 10080) return { error: 'Pick a reminder time of up to 1 week before' }
    data.remindBefore = n
  }
  const phone = str(input.phone)
  if (phone) {
    if (!PHONE_RE.test(phone)) return { error: 'Use digits, spaces and + ( ) - only' }
    data.phone = phone
  }
  if (APPT_KINDS.some((k) => k.id === input.kind)) data.kind = input.kind
  if (typeof input.hub === 'string' && HUBS.includes(input.hub)) data.hub = input.hub
  if (input.done === true) data.done = true
  return { data, date }
}

/** Start of the visit as a local Date; the end of that day when there is no time. */
function startOf(a: Pick<Appointment, 'date' | 'time'>): Date {
  const d = parseISO(a.date)
  if (a.time && TIME_RE.test(a.time)) {
    const [h, m] = a.time.split(':').map(Number)
    d.setHours(h, m, 0, 0)
  } else d.setHours(23, 59, 59, 999)
  return d
}
const HOUR = 3_600_000

/** Upcoming: not done and starting no earlier than an hour ago, soonest first. Past: the rest, newest first. */
export function splitUpcoming<T extends Appointment>(list: readonly T[], now: Date): { upcoming: T[]; past: T[] } {
  const limit = now.getTime() - HOUR
  const keyed = list.map((a) => ({ a, t: startOf(a).getTime() }))
  const isUp = (x: { a: T; t: number }) => !x.a.done && x.t >= limit
  return {
    upcoming: keyed.filter(isUp).sort((x, y) => x.t - y.t).map((x) => x.a),
    past: keyed.filter((x) => !isUp(x)).sort((x, y) => y.t - x.t).map((x) => x.a),
  }
}

export function nextAppointment<T extends Appointment>(list: readonly T[], now: Date): T | null {
  return splitUpcoming(list, now).upcoming[0] ?? null
}

export function countdownLabel(appt: Pick<Appointment, 'date' | 'time'>, now: Date): string {
  const hasTime = !!appt.time && TIME_RE.test(appt.time)
  if (hasTime && Math.abs(startOf(appt).getTime() - now.getTime()) <= HOUR) return 'Now'
  const days = daysBetween(now, parseISO(appt.date))
  const at = hasTime ? ` at ${appt.time}` : ''
  if (days === 0) return `Today${at}`
  if (days === 1) return `Tomorrow${at}`
  if (days === -1) return 'Yesterday'
  if (days >= 14) return `In ${Math.floor(days / 7)} weeks`
  if (days > 1) return `In ${days} days`
  if (days >= -60) return `${-days} days ago`
  return friendlyDate(appt.date, toISO(now))
}

const p2 = (n: number) => String(n).padStart(2, '0')
const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
/** Folds a content line at 75 octets (never inside a character); continuation lines start with one space. */
function fold(line: string): string {
  const enc = new TextEncoder()
  const out: string[] = []
  let cur = ''
  let size = 0
  for (const ch of line) {
    const n = enc.encode(ch).length
    if (size + n > (out.length ? 74 : 75)) {
      out.push(cur)
      cur = ''
      size = 0
    }
    cur += ch
    size += n
  }
  out.push(cur)
  return out.map((l, i) => (i ? ` ${l}` : l)).join('\r\n')
}

/** An iCalendar (RFC 5545) file for one appointment. Floating local time; all-day when there is no time. */
export function toICS(appt: Appointment, now: Date): string {
  const ymd = appt.date.replace(/-/g, '')
  const stamp = `${now.getUTCFullYear()}${p2(now.getUTCMonth() + 1)}${p2(now.getUTCDate())}T${p2(now.getUTCHours())}${p2(now.getUTCMinutes())}${p2(now.getUTCSeconds())}Z`
  const hasTime = !!appt.time && TIME_RE.test(appt.time)
  const desc: string[] = []
  if (appt.reason) desc.push(appt.reason)
  if (appt.questions?.length) desc.push('Questions:', ...appt.questions)
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Bloomly//EN', 'BEGIN:VEVENT', `UID:${appt.id}@bloomly`, `DTSTAMP:${stamp}`]
  if (hasTime) lines.push(`DTSTART:${ymd}T${appt.time!.replace(':', '')}00`, `DURATION:PT${appt.durationMin ?? 30}M`)
  else lines.push(`DTSTART;VALUE=DATE:${ymd}`)
  lines.push(`SUMMARY:${esc(`Appointment with ${appt.doctor}`)}`)
  if (appt.place) lines.push(`LOCATION:${esc(appt.place)}`)
  if (desc.length) lines.push(`DESCRIPTION:${esc(desc.join('\n'))}`)
  lines.push('END:VEVENT', 'END:VCALENDAR')
  return lines.map(fold).join('\r\n') + '\r\n'
}

export function icsFileName(appt: Pick<Appointment, 'date' | 'doctor'>): string {
  const slug = appt.doctor.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'visit'
  return `appointment-${appt.date}-${slug}.ics`
}
