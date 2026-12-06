import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  APPT_KINDS, APPT_LIMITS, buildAppointment, countdownLabel, icsFileName, nextAppointment, splitUpcoming, toICS,
  type Appointment,
} from '../lib/appointments'
import { friendlyDate, weekdayShort } from '../lib/dates'

const ok = (r: ReturnType<typeof buildAppointment>) => {
  if ('error' in r) throw new Error(r.error)
  return r
}
const err = (r: ReturnType<typeof buildAppointment>) => ('error' in r ? r.error : null)
const appt = (o: Partial<Appointment> & { id: string; date: string }): Appointment => ({ doctor: 'Dr Rao', ...o })

describe('friendlyDate / weekdayShort', () => {
  it('names near days and formats the rest', () => {
    expect(friendlyDate('2026-06-09', '2026-06-09')).toBe('Today')
    expect(friendlyDate('2026-06-10', '2026-06-09')).toBe('Tomorrow')
    expect(friendlyDate('2026-06-08', '2026-06-09')).toBe('Yesterday')
    expect(friendlyDate('2026-06-15', '2026-06-09')).toBe('Mon, 15 Jun')
    expect(friendlyDate('2027-06-09', '2026-06-09')).toBe('Wed, 9 Jun 2027')
    expect(friendlyDate('2025-12-31', '2026-01-01')).toBe('Yesterday')
  })
  it('weekdayShort', () => {
    expect(weekdayShort('2026-06-09')).toBe('Tue')
    expect(weekdayShort('2026-06-14')).toBe('Sun')
  })
})

describe('buildAppointment', () => {
  it('builds a minimal appointment', () => {
    expect(ok(buildAppointment({ doctor: '  Dr Rao ' }, '2026-06-09'))).toEqual({ date: '2026-06-09', data: { doctor: 'Dr Rao' } })
  })
  it('validates date, doctor, time', () => {
    expect(err(buildAppointment({ doctor: 'A' }, ''))).toBe('Pick a date')
    expect(err(buildAppointment({ doctor: 'A' }, '2026-02-30'))).toBe('Pick a date')
    expect(err(buildAppointment({ doctor: '  ' }, '2026-06-09'))).toBe('Add who the appointment is with')
    expect(err(buildAppointment({ doctor: 'x'.repeat(121) }, '2026-06-09'))).toBeTruthy()
    expect(err(buildAppointment({ doctor: 'A', time: '9:30' }, '2026-06-09'))).toBe('Use a time like 09:30')
    expect(ok(buildAppointment({ doctor: 'A', time: '09:30' }, '2026-06-09')).data.time).toBe('09:30')
  })
  it('limits text fields', () => {
    for (const k of ['place', 'reason', 'notes'] as const) {
      expect(err(buildAppointment({ doctor: 'A', [k]: 'x'.repeat(APPT_LIMITS[k] + 1) }, '2026-06-09'))).toBeTruthy()
      expect(ok(buildAppointment({ doctor: 'A', [k]: 'x'.repeat(APPT_LIMITS[k]) }, '2026-06-09')).data[k]).toHaveLength(APPT_LIMITS[k])
    }
  })
  it('cleans questions', () => {
    expect(ok(buildAppointment({ doctor: 'A', questions: [' a ', '', '  '] }, '2026-06-09')).data.questions).toEqual(['a'])
    expect(ok(buildAppointment({ doctor: 'A', questions: ['', ' '] }, '2026-06-09')).data.questions).toBeUndefined()
    expect(ok(buildAppointment({ doctor: 'A', questions: Array.from({ length: 25 }, (_, i) => `q${i}`) }, '2026-06-09')).data.questions).toHaveLength(20)
    expect(err(buildAppointment({ doctor: 'A', questions: ['x'.repeat(201)] }, '2026-06-09'))).toBe('Questions can be at most 200 characters each')
  })
  it('checks duration, reminder and phone', () => {
    const b = (o: object) => buildAppointment({ doctor: 'A', ...o }, '2026-06-09')
    expect(err(b({ durationMin: 4 }))).toBeTruthy()
    expect(err(b({ durationMin: 601 }))).toBeTruthy()
    expect(err(b({ durationMin: 10.5 }))).toBeTruthy()
    expect(ok(b({ durationMin: 600 })).data.durationMin).toBe(600)
    expect(err(b({ remindBefore: -1 }))).toBeTruthy()
    expect(err(b({ remindBefore: 10081 }))).toBeTruthy()
    expect(ok(b({ remindBefore: 0 })).data.remindBefore).toBe(0)
    expect(err(b({ phone: 'abc' }))).toBe('Use digits, spaces and + ( ) - only')
    expect(ok(b({ phone: '+44 (20) 7946-0000' })).data.phone).toBe('+44 (20) 7946-0000')
  })
  it('drops invalid kind/hub, keeps done only when true, keeps unknown keys', () => {
    const d = ok(buildAppointment({ doctor: 'A', kind: 'x' as never, hub: 'nope' as never, done: false, someFutureKey: { a: 1 } }, '2026-06-09')).data
    expect(d).toEqual({ doctor: 'A', someFutureKey: { a: 1 } })
    expect(ok(buildAppointment({ doctor: 'A', kind: 'scan', hub: 'pcos', done: true }, '2026-06-09')).data).toEqual({ doctor: 'A', kind: 'scan', hub: 'pcos', done: true })
    expect(APPT_KINDS).toHaveLength(8)
  })
  it('property: any success satisfies the contract', () => {
    const text = fc.oneof(fc.string({ maxLength: 700 }), fc.constant(undefined))
    fc.assert(
      fc.property(
        fc.record({
          doctor: fc.string({ maxLength: 150 }), time: text, place: fc.string({ maxLength: 250 }), reason: text, notes: text, phone: text,
          questions: fc.array(fc.string({ maxLength: 250 }), { maxLength: 30 }),
          durationMin: fc.oneof(fc.integer({ min: -5, max: 700 }), fc.constant(undefined)),
          remindBefore: fc.oneof(fc.integer({ min: -5, max: 11000 }), fc.constant(undefined)),
          kind: fc.oneof(fc.constantFrom(...APPT_KINDS.map((k) => k.id)), fc.string({ maxLength: 5 })),
          hub: fc.string({ maxLength: 8 }), done: fc.boolean(),
        }, { requiredKeys: ['doctor'] }),
        (input) => {
          const r = buildAppointment(input as never, '2026-06-09')
          if ('error' in r) return true
          const d = r.data
          expect(d.doctor.length).toBeGreaterThan(0)
          expect(d.doctor.length).toBeLessThanOrEqual(120)
          if (d.time) expect(d.time).toMatch(/^([01]\d|2[0-3]):[0-5]\d$/)
          for (const k of ['place', 'reason', 'notes'] as const) if (d[k] !== undefined) expect(d[k]!.length).toBeLessThanOrEqual(APPT_LIMITS[k])
          if (d.questions) {
            expect(d.questions.length).toBeLessThanOrEqual(20)
            for (const q of d.questions) expect(q.length >= 1 && q.length <= 200).toBe(true)
          }
          if (d.durationMin !== undefined) expect(d.durationMin >= 5 && d.durationMin <= 600).toBe(true)
          if (d.remindBefore !== undefined) expect(d.remindBefore >= 0 && d.remindBefore <= 10080).toBe(true)
          if (d.phone) expect(d.phone).toMatch(/^[+0-9() .-]{3,30}$/)
          if (d.done !== undefined) expect(d.done).toBe(true)
          if (d.kind) expect(APPT_KINDS.some((k) => k.id === d.kind)).toBe(true)
          if (d.hub) expect(['pcos', 'liver', 'general']).toContain(d.hub)
          return true
        },
      ),
    )
  })
})

describe('splitUpcoming / nextAppointment', () => {
  const now = new Date(2026, 5, 9, 12, 0)
  const list = [
    appt({ id: 'a', date: '2026-06-09', time: '11:30' }), // 30 min ago: still current
    appt({ id: 'b', date: '2026-06-09', time: '10:59' }), // 61 min ago: past
    appt({ id: 'c', date: '2026-06-09' }), // no time: end of day, upcoming
    appt({ id: 'd', date: '2026-06-08' }), // yesterday, no time: past
    appt({ id: 'e', date: '2026-06-10', time: '08:00', done: true }), // done: past
    appt({ id: 'f', date: '2026-06-09', time: '15:00' }),
    appt({ id: 'g', date: '2026-06-11', time: '09:00' }),
  ]
  it('splits and orders', () => {
    const { upcoming, past } = splitUpcoming(list, now)
    expect(upcoming.map((x) => x.id)).toEqual(['a', 'f', 'c', 'g'])
    expect(past.map((x) => x.id)).toEqual(['e', 'b', 'd'])
  })
  it('exact boundary of 60 minutes is upcoming', () => {
    expect(splitUpcoming([appt({ id: 'x', date: '2026-06-09', time: '11:00' })], now).upcoming).toHaveLength(1)
  })
  it('nextAppointment', () => {
    expect(nextAppointment(list, now)?.id).toBe('a')
    expect(nextAppointment([list[1]], now)).toBeNull()
  })
})

describe('countdownLabel', () => {
  const now = new Date(2026, 5, 9, 12, 0)
  const L = (date: string, time?: string) => countdownLabel({ date, time }, now)
  it('covers the ranges', () => {
    expect(L('2026-06-09', '12:45')).toBe('Now')
    expect(L('2026-06-09', '11:00')).toBe('Now')
    expect(L('2026-06-09', '10:30')).toBe('Today at 10:30')
    expect(L('2026-06-09')).toBe('Today')
    expect(L('2026-06-10', '09:00')).toBe('Tomorrow at 09:00')
    expect(L('2026-06-10')).toBe('Tomorrow')
    expect(L('2026-06-12')).toBe('In 3 days')
    expect(L('2026-06-22')).toBe('In 13 days')
    expect(L('2026-06-23')).toBe('In 2 weeks')
    expect(L('2026-06-08')).toBe('Yesterday')
    expect(L('2026-06-06')).toBe('3 days ago')
    expect(L('2026-04-10')).toBe('60 days ago')
    expect(L('2026-04-09')).toBe('Thu, 9 Apr')
  })
})

describe('toICS / icsFileName', () => {
  const now = new Date(Date.UTC(2026, 5, 1, 8, 5, 3))
  it('builds a timed event', () => {
    const s = toICS(appt({ id: 'r1', date: '2026-06-09', time: '09:30', durationMin: 45, place: 'Clinic, Room 2; North', reason: 'Check\nresults', questions: ['Is a, b?'] }), now)
    expect(s.endsWith('\r\n')).toBe(true)
    expect(s.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/)
    const lines = s.split('\r\n')
    expect(lines.slice(0, 3)).toEqual(['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Bloomly//EN'])
    expect(lines).toContain('UID:r1@bloomly')
    expect(lines).toContain('DTSTAMP:20260601T080503Z')
    expect(lines).toContain('DTSTART:20260609T093000')
    expect(lines).toContain('DURATION:PT45M')
    expect(lines).toContain('SUMMARY:Appointment with Dr Rao')
    expect(lines).toContain('LOCATION:Clinic\\, Room 2\\; North')
    expect(lines).toContain('DESCRIPTION:Check\\nresults\\nQuestions:\\nIs a\\, b?')
    expect(lines).toContain('END:VCALENDAR')
  })
  it('all-day form has no DURATION and defaults to 30 minutes when timed', () => {
    const s = toICS(appt({ id: 'r2', date: '2026-06-09' }), now)
    expect(s).toContain('DTSTART;VALUE=DATE:20260609')
    expect(s).not.toContain('DURATION')
    expect(toICS(appt({ id: 'r3', date: '2026-06-09', time: '10:00' }), now)).toContain('DURATION:PT30M')
  })
  it('folds long lines at 75 octets and escapes backslashes', () => {
    const s = toICS(appt({ id: 'r4', date: '2026-06-09', reason: 'é'.repeat(100) + '\\' }), now)
    const enc = new TextEncoder()
    for (const l of s.split('\r\n')) expect(enc.encode(l).length).toBeLessThanOrEqual(75)
    const unfolded = s.replace(/\r\n /g, '')
    expect(unfolded).toContain('DESCRIPTION:' + 'é'.repeat(100) + '\\\\')
  })
  it('file name', () => {
    expect(icsFileName({ date: '2026-06-09', doctor: 'Dr. Rao' })).toBe('appointment-2026-06-09-dr-rao.ics')
    expect(icsFileName({ date: '2026-06-09', doctor: '!!!' })).toBe('appointment-2026-06-09-visit.ics')
  })
})
