import type { ReminderOccurrence } from '../lib/reminders/occurrences'
import { normalizePrefs } from '../lib/reminders/prefs'
import { FIRE_WINDOW_MS, fireDecision, inQuietHours, type DeliveryGate } from '../lib/reminders/scheduler'

/** A water occurrence due at 2025-03-10 09:00 local time. */
const occ: ReminderOccurrence = {
  type: 'water',
  day: '2025-03-10',
  time: '09:00',
  key: 'water:2025-03-10:09:00',
  route: '/wellness',
}

/** The due instant built with local constructors, so the test is time-zone independent. */
const due = new Date(2025, 2, 10, 9, 0)
const at = (offsetMs: number): Date => new Date(due.getTime() + offsetMs)

const open: DeliveryGate = { permission: 'granted', deviceOn: true }
const prefs = normalizePrefs({ water: true })
const none: ReadonlySet<string> = new Set()

describe('fireDecision Fire_Window', () => {
  it('shows at the window start (now === due)', () => {
    expect(fireDecision(occ, at(0), open, prefs, none)).toBe('show')
  })

  it('shows at the window end (due + 5 min) and skips 1 ms later as late', () => {
    expect(FIRE_WINDOW_MS).toBe(5 * 60 * 1000)
    expect(fireDecision(occ, at(FIRE_WINDOW_MS), open, prefs, none)).toBe('show')
    expect(fireDecision(occ, at(FIRE_WINDOW_MS + 1), open, prefs, none)).toBe('skip-late')
  })

  it('skips a check well after the window as late', () => {
    expect(fireDecision(occ, at(60 * 60 * 1000), open, prefs, none)).toBe('skip-late')
  })

  it('is not due 1 ms before the due instant', () => {
    expect(fireDecision(occ, at(-1), open, prefs, none)).toBe('not-due')
  })

  it('is not due when the occurrence day or time cannot be parsed', () => {
    expect(fireDecision({ ...occ, day: 'not-a-day' }, at(0), open, prefs, none)).toBe('not-due')
    expect(fireDecision({ ...occ, time: 'xx:yy' }, at(0), open, prefs, none)).toBe('not-due')
  })
})

describe('fireDecision Quiet_Hours', () => {
  const quiet = normalizePrefs({ water: true, quietStart: '22:00', quietEnd: '07:00' })
  const occAt = (day: string, time: string): ReminderOccurrence => ({ ...occ, day, time, key: `water:${day}:${time}` })

  it('skips inside Quiet_Hours that wrap past midnight', () => {
    expect(fireDecision(occAt('2025-03-10', '23:30'), new Date(2025, 2, 10, 23, 30), open, quiet, none)).toBe(
      'skip-quiet',
    )
    expect(fireDecision(occAt('2025-03-11', '06:59'), new Date(2025, 2, 11, 6, 59), open, quiet, none)).toBe(
      'skip-quiet',
    )
  })

  it('shows at the Quiet_Hours end (07:00 is not quiet)', () => {
    expect(fireDecision(occAt('2025-03-11', '07:00'), new Date(2025, 2, 11, 7, 0), open, quiet, none)).toBe('show')
  })

  it('skips inside same-day Quiet_Hours', () => {
    const lunch = normalizePrefs({ water: true, quietStart: '12:00', quietEnd: '14:00' })
    expect(fireDecision(occAt('2025-03-10', '13:00'), new Date(2025, 2, 10, 13, 0), open, lunch, none)).toBe(
      'skip-quiet',
    )
    expect(fireDecision(occAt('2025-03-10', '14:00'), new Date(2025, 2, 10, 14, 0), open, lunch, none)).toBe('show')
  })

  it('is never quiet when the bounds are equal, absent, or invalid', () => {
    const now = new Date(2025, 2, 10, 23, 30)
    const late = occAt('2025-03-10', '23:30')
    const variants = [
      normalizePrefs({ water: true, quietStart: '22:00', quietEnd: '22:00' }),
      normalizePrefs({ water: true }),
      normalizePrefs({ water: true, quietStart: '22:00' }),
      normalizePrefs({ water: true, quietStart: '25:00', quietEnd: '07:00' }),
    ]
    for (const p of variants) expect(fireDecision(late, now, open, p, none)).toBe('show')
    expect(inQuietHours('23:30', '22:00', '22:00')).toBe(false)
    expect(inQuietHours('23:30', undefined, '07:00')).toBe(false)
    expect(inQuietHours('23:30', 'bad', '07:00')).toBe(false)
    expect(inQuietHours('23:30', '22:00', '7:00')).toBe(false)
  })
})

describe('fireDecision gates and handled keys', () => {
  it.each(['denied', 'default', 'unsupported'] as const)('skips when permission is %s', (permission) => {
    expect(fireDecision(occ, at(0), { permission, deviceOn: true }, prefs, none)).toBe('skip-gate')
  })

  it('skips when the Device_Reminder_Switch is off', () => {
    expect(fireDecision(occ, at(0), { permission: 'granted', deviceOn: false }, prefs, none)).toBe('skip-gate')
  })

  it('skips when the Type_Switch is off', () => {
    expect(fireDecision(occ, at(0), open, normalizePrefs({ water: false }), none)).toBe('skip-gate')
    const bedtime: ReminderOccurrence = { ...occ, type: 'bedtime', key: 'bedtime:2025-03-10:09:00' }
    expect(fireDecision(bedtime, at(0), open, normalizePrefs({ water: true, sleep: false }), none)).toBe('skip-gate')
  })

  it('skips a second check of a key already handled', () => {
    const handled = new Set<string>()
    expect(fireDecision(occ, at(0), open, prefs, handled)).toBe('show')
    handled.add(occ.key)
    expect(fireDecision(occ, at(60 * 1000), open, prefs, handled)).toBe('skip-handled')
  })
})

describe('inQuietHours', () => {
  it('accepts a HH:mm string and a Date with the same result', () => {
    const cases: Array<[string, Date, boolean]> = [
      ['23:30', new Date(2025, 2, 10, 23, 30), true],
      ['06:59', new Date(2025, 2, 11, 6, 59), true],
      ['07:00', new Date(2025, 2, 11, 7, 0), false],
      ['22:00', new Date(2025, 2, 10, 22, 0), true],
      ['21:59', new Date(2025, 2, 10, 21, 59), false],
    ]
    for (const [hhmm, date, expected] of cases) {
      expect(inQuietHours(hhmm, '22:00', '07:00')).toBe(expected)
      expect(inQuietHours(date, '22:00', '07:00')).toBe(expected)
    }
  })

  it('is false for an invalid now', () => {
    expect(inQuietHours('nope', '22:00', '07:00')).toBe(false)
    expect(inQuietHours(new Date(Number.NaN), '22:00', '07:00')).toBe(false)
  })
})
