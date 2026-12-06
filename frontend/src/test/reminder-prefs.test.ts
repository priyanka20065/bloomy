import { NOTIFICATION_KEYS, parseProfile } from '../lib/profile'
import { DEFAULT_PLANNER_TIME, normalizePrefs, REMINDER_KEYS, withChange } from '../lib/reminders/prefs'

/** A notifications object as onboarding step 8 saves it (Phase 9 and earlier). */
const onboardingSaved = {
  water: true,
  meals: false,
  period: true,
  medicines: true,
  tasks: false,
  sleep: true,
  mood: false,
  selfCare: true,
  quietStart: '22:00',
  quietEnd: '07:00',
  hidePreviews: false,
}

describe('normalizePrefs', () => {
  it('returns the defaults for a non-object value and never throws', () => {
    for (const raw of [undefined, null, 'x', 42, true, [], [true]]) {
      const p = normalizePrefs(raw)
      for (const k of NOTIFICATION_KEYS) expect(p[k]).toBe(false)
      for (const k of REMINDER_KEYS) expect(p[k]).toBe(false)
      expect(p.plannerTime).toBe(DEFAULT_PLANNER_TIME)
      expect(p.hidePreviews).toBe(true)
      expect('quietStart' in p).toBe(false)
      expect('quietEnd' in p).toBe(false)
    }
    expect(DEFAULT_PLANNER_TIME).toBe('08:00')
  })

  it('reads the reminder keys as booleans and treats non-booleans as false', () => {
    expect(normalizePrefs({ appointments: true, planner: true, habits: false })).toMatchObject({
      appointments: true,
      planner: true,
      habits: false,
    })
    expect(normalizePrefs({ appointments: 'true', planner: 1, habits: null })).toMatchObject({
      appointments: false,
      planner: false,
      habits: false,
    })
  })

  it('keeps a valid plannerTime', () => {
    for (const t of ['00:00', '06:30', '08:00', '23:59']) expect(normalizePrefs({ plannerTime: t }).plannerTime).toBe(t)
  })

  it('treats an invalid plannerTime as 08:00', () => {
    for (const t of ['24:00', '7:30', '07:60', '0730', '07:30:00', ' 07:30', '', 'morning', 730, null, true, {}]) {
      expect(normalizePrefs({ plannerTime: t }).plannerTime).toBe('08:00')
    }
  })

  it('preserves unknown keys unchanged', () => {
    const nested = { a: [1, 2] }
    const p = normalizePrefs({ water: true, futureKey: 'kept', nested, count: 3 }) as unknown as Record<string, unknown>
    expect(p.futureKey).toBe('kept')
    expect(p.nested).toEqual(nested)
    expect(p.count).toBe(3)
    expect(p.water).toBe(true)
  })

  it('reads the onboarding keys with their existing defaults', () => {
    const p = normalizePrefs(onboardingSaved)
    expect(p).toEqual({
      ...onboardingSaved,
      appointments: false,
      planner: false,
      habits: false,
      plannerTime: '08:00',
    })
    // Same values as the existing profile parser for every existing key.
    const legacy = parseProfile({ notifications: onboardingSaved }).notifications!
    for (const k of [...NOTIFICATION_KEYS, 'quietStart', 'quietEnd', 'hidePreviews'] as const) expect(p[k]).toBe(legacy[k])
  })

  it('drops invalid quiet hours and defaults hidePreviews to true', () => {
    const p = normalizePrefs({ quietStart: '25:00', quietEnd: 2200, hidePreviews: 'no', water: 'yes' })
    expect('quietStart' in p).toBe(false)
    expect('quietEnd' in p).toBe(false)
    expect(p.hidePreviews).toBe(true)
    expect(p.water).toBe(false)
  })

  it('leaves the existing profile parser working when the new keys are stored', () => {
    const stored = { ...onboardingSaved, appointments: true, planner: true, habits: true, plannerTime: '07:15' }
    expect(parseProfile({ notifications: stored }).notifications).toMatchObject(onboardingSaved)
  })
})

describe('withChange', () => {
  it('returns the complete object with only the changed keys different and no mutation', () => {
    const base = normalizePrefs({ ...onboardingSaved, futureKey: 'kept' })
    const snapshot = { ...base }
    const next = withChange(base, { planner: true, plannerTime: '09:45' })
    expect(next).not.toBe(base)
    expect(base).toEqual(snapshot)
    expect(next).toEqual({ ...snapshot, planner: true, plannerTime: '09:45' })
    expect((next as unknown as Record<string, unknown>).futureKey).toBe('kept')
  })

  it('removes quiet hours on undefined and ignores undefined for required keys', () => {
    const base = normalizePrefs(onboardingSaved)
    const next = withChange(base, { quietStart: undefined, quietEnd: undefined, water: undefined, plannerTime: undefined })
    expect('quietStart' in next).toBe(false)
    expect('quietEnd' in next).toBe(false)
    expect(next.water).toBe(true)
    expect(next.plannerTime).toBe('08:00')
    expect(base.quietStart).toBe('22:00')
  })
})
