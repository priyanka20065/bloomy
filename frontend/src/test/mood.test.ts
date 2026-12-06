import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { addDays, parseISO, toISO } from '../lib/dates'
import {
  EMOTION_TAGS,
  LOW_MOODS,
  MAX_TAGS,
  MIN_MOOD_DAYS,
  MOODS,
  MOOD_IDS,
  SOURCES,
  TAG_RE,
  buildMoodLog,
  cleanMood,
  dominantByDay,
  dominantMood,
  distribution,
  moodInsights,
  moodReaction,
  slugifyTag,
  tagFrequency,
  moodByPhase,
  type MoodEntry,
  type MoodId,
} from '../lib/mood'
import { DIAGNOSTIC_WORDS } from '../lib/wellness'

const RUNS = { numRuns: 150 }
const TODAY = '2025-06-30'
const day = (n: number) => toISO(addDays(parseISO(TODAY), n))
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/
const MEDICAL = /\b(diagnos\w*|disease|disorder|depress\w*|therapy|medicat\w*|prescri\w+|treat\w*|cure[sd]?|clinical|mg|dose)\b/i

const moodArb = fc.constantFrom(...MOOD_IDS)
const entryArb = fc.record({
  mood: moodArb,
  off: fc.integer({ min: -40, max: 0 }),
  intensity: fc.option(fc.integer({ min: 1, max: 5 }), { nil: undefined }),
  tags: fc.array(fc.constantFrom(...EMOTION_TAGS), { maxLength: 4 }),
})
const toEntries = (xs: { mood: MoodId; off: number; intensity?: number; tags: string[] }[]): MoodEntry[] =>
  xs.map((x, i) => ({ id: `m${i}`, date: day(x.off), mood: x.mood, intensity: x.intensity, tags: x.tags, createdAt: String(1000 + i).padStart(6, '0') }))

describe('mood contract', () => {
  it('has the nine server moods', () => {
    expect([...MOOD_IDS]).toEqual(['happy', 'excited', 'calm', 'okay', 'sad', 'anxious', 'stressed', 'irritated', 'tired'])
    expect(MOODS.map((m) => m.id)).toEqual([...MOOD_IDS])
    expect(SOURCES).toEqual(['manual', 'voice', 'checkin'])
  })
  it('rejects a missing or unknown mood', () => {
    expect('error' in buildMoodLog({})).toBe(true)
    expect('error' in buildMoodLog({ mood: 'furious' as never })).toBe(true)
  })
  it('rejects a note over 2000 characters', () => {
    expect('error' in buildMoodLog({ mood: 'happy', note: 'x'.repeat(2001) })).toBe(true)
    const ok = buildMoodLog({ mood: 'happy', note: 'x'.repeat(2000) })
    expect('data' in ok && ok.data.note?.length).toBe(2000)
  })
  it('drops out-of-range intensity, bad time and unknown source', () => {
    const r = buildMoodLog({ mood: 'sad', intensity: 6, time: '25:00', source: 'x' as never })
    expect(r).toEqual({ data: { mood: 'sad' } })
    expect(buildMoodLog({ mood: 'sad', intensity: 2.5 })).toEqual({ data: { mood: 'sad' } })
  })

  it('property: any accepted payload satisfies the server contract', () => {
    fc.assert(
      fc.property(
        fc.record(
          {
            mood: fc.oneof(moodArb, fc.string()),
            intensity: fc.oneof(fc.integer({ min: -3, max: 9 }), fc.double({ noNaN: false })),
            time: fc.oneof(fc.string(), fc.constantFrom('00:00', '23:59', '24:00', '9:30', '12:60')),
            tags: fc.array(fc.string(), { maxLength: 30 }),
            note: fc.string({ maxLength: 2600 }),
            source: fc.oneof(fc.constantFrom(...SOURCES), fc.string()),
          },
          { requiredKeys: [] },
        ),
        (input) => {
          const r = buildMoodLog(input as never)
          if ('error' in r) return true
          const d = r.data
          expect(MOOD_IDS).toContain(d.mood)
          if (d.intensity !== undefined) expect(Number.isInteger(d.intensity) && d.intensity >= 1 && d.intensity <= 5).toBe(true)
          if (d.time !== undefined) expect(d.time).toMatch(HHMM)
          if (d.tags !== undefined) {
            expect(d.tags.length).toBeGreaterThan(0)
            expect(d.tags.length).toBeLessThanOrEqual(MAX_TAGS)
            expect(new Set(d.tags).size).toBe(d.tags.length)
            for (const t of d.tags) expect(t).toMatch(TAG_RE)
          }
          if (d.note !== undefined) expect(d.note.length).toBeLessThanOrEqual(2000)
          if (d.source !== undefined) expect(SOURCES).toContain(d.source)
          return true
        },
      ),
      RUNS,
    )
  })
  it('property: unknown moods are always rejected', () => {
    fc.assert(
      fc.property(fc.string().filter((s) => !(MOOD_IDS as readonly string[]).includes(s)), (m) => {
        expect('error' in buildMoodLog({ mood: m as never })).toBe(true)
        expect(cleanMood({ mood: m as never })).toBeNull()
      }),
      RUNS,
    )
  })
  it('property: a valid payload passes through unchanged', () => {
    fc.assert(
      fc.property(moodArb, fc.integer({ min: 1, max: 5 }), fc.constantFrom(...SOURCES), fc.constantFrom(...EMOTION_TAGS), (mood, intensity, source, tag) => {
        expect(buildMoodLog({ mood, intensity, source, tags: [tag], time: '08:15' })).toEqual({ data: { mood, intensity, source, tags: [tag], time: '08:15' } })
      }),
      RUNS,
    )
  })
})

describe('slugifyTag', () => {
  it('examples', () => {
    expect(slugifyTag('  Feeling Great ')).toBe('feeling-great')
    expect(slugifyTag('123abc')).toBe('abc')
    expect(slugifyTag('!!!')).toBe('')
    expect(slugifyTag('a'.repeat(50))).toHaveLength(30)
  })
  it('property: output is empty or matches the tag regex', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 80 }), (s) => {
        const t = slugifyTag(s)
        expect(t === '' || TAG_RE.test(t)).toBe(true)
      }),
      RUNS,
    )
  })
  it('property: idempotent', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 80 }), (s) => {
        const t = slugifyTag(s)
        expect(slugifyTag(t)).toBe(t)
      }),
      RUNS,
    )
  })
  it('every preset tag is already valid', () => {
    for (const t of EMOTION_TAGS) expect(slugifyTag(t)).toBe(t)
  })
})

describe('dominant mood and distribution', () => {
  it('examples', () => {
    expect(dominantMood([])).toBeNull()
    expect(dominantMood([{ mood: 'happy' }, { mood: 'sad' }, { mood: 'sad' }])).toBe('sad')
    expect(dominantMood([{ mood: 'happy' }, { mood: 'sad' }])).toBe('sad')
    expect(dominantMood([{ mood: 'sad' }, { mood: 'happy' }])).toBe('happy')
  })
  it('property: dominant has the max count; ties go to the latest entry', () => {
    fc.assert(
      fc.property(fc.array(moodArb, { minLength: 1, maxLength: 30 }), (moods) => {
        const dom = dominantMood(moods.map((mood) => ({ mood })))!
        const counts = distribution(moods.map((mood) => ({ mood })))
        const max = Math.max(...Object.values(counts))
        expect(counts[dom]).toBe(max)
        const tied = MOOD_IDS.filter((m) => counts[m] === max)
        const latest = [...tied].sort((a, b) => moods.lastIndexOf(b) - moods.lastIndexOf(a))[0]
        expect(dom).toBe(latest)
      }),
      RUNS,
    )
  })
  it('property: distribution counts sum to the number of entries', () => {
    fc.assert(
      fc.property(fc.array(moodArb, { maxLength: 40 }), (moods) => {
        const c = distribution(moods.map((mood) => ({ mood })))
        expect(Object.values(c).reduce((a, b) => a + b, 0)).toBe(moods.length)
      }),
      RUNS,
    )
  })
  it('distribution ignores unknown moods', () => {
    const c = distribution([{ mood: 'happy' }, { mood: 'zzz' }])
    expect(Object.values(c).reduce((a, b) => a + b, 0)).toBe(1)
  })
  it('property: dominantByDay has one valid mood per day with entries', () => {
    fc.assert(
      fc.property(fc.array(entryArb, { maxLength: 40 }), (xs) => {
        const entries = toEntries(xs)
        const by = dominantByDay(entries)
        expect(by.size).toBe(new Set(entries.map((e) => e.date)).size)
        for (const [d, m] of by) expect(entries.some((e) => e.date === d && e.mood === m)).toBe(true)
      }),
      RUNS,
    )
  })
  it('property: tagFrequency is sorted, positive and within the limit', () => {
    fc.assert(
      fc.property(fc.array(entryArb, { maxLength: 30 }), fc.integer({ min: 1, max: 6 }), (xs, limit) => {
        const f = tagFrequency(toEntries(xs), limit)
        expect(f.length).toBeLessThanOrEqual(limit)
        for (let i = 1; i < f.length; i++) expect(f[i - 1].count).toBeGreaterThanOrEqual(f[i].count)
        for (const t of f) expect(t.count).toBeGreaterThan(0)
      }),
      RUNS,
    )
  })
  it('property: moodByPhase entries only count dates with a phase', () => {
    fc.assert(
      fc.property(fc.array(entryArb, { maxLength: 30 }), (xs) => {
        const entries = toEntries(xs)
        const phaseOf = (d: string) => (d.endsWith('0') || d.endsWith('1') ? null : (['menstrual', 'luteal'] as const)[d.charCodeAt(9) % 2])
        const out = moodByPhase(entries, phaseOf)
        expect(out.reduce((s, p) => s + p.entries, 0)).toBe(entries.filter((e) => phaseOf(e.date)).length)
      }),
      RUNS,
    )
  })
})

describe('mood insights', () => {
  const mk = (n: number, mood: MoodId = 'happy', tags: string[] = ['grateful']): MoodEntry[] =>
    Array.from({ length: n }, (_, i) => ({ id: `e${i}`, date: day(-i), mood, tags }))
  it('needs the minimum number of days', () => {
    expect(moodInsights({ entries: mk(MIN_MOOD_DAYS - 1), today: TODAY, days: 30 })).toEqual([])
    expect(moodInsights({ entries: mk(MIN_MOOD_DAYS), today: TODAY, days: 30 }).length).toBeGreaterThan(0)
  })
  it('property: no insight below the sample; none match diagnostic words', () => {
    fc.assert(
      fc.property(fc.array(entryArb, { maxLength: 50 }), fc.constantFrom(7, 30), (xs, days) => {
        const entries = toEntries(xs)
        const sleep = new Map(entries.map((e, i) => [e.date, 5 + (i % 4)]))
        const energy = new Map(entries.map((e, i) => [e.date, 1 + (i % 5)]))
        const out = moodInsights({ entries, today: TODAY, days, sleepHours: sleep, energy })
        const inWin = new Set(entries.filter((e) => e.date >= day(-(days - 1))).map((e) => e.date))
        if (inWin.size < MIN_MOOD_DAYS) expect(out).toEqual([])
        for (const i of out) {
          expect(i.text).not.toMatch(DIAGNOSTIC_WORDS)
          expect(i.text).not.toMatch(MEDICAL)
        }
      }),
      RUNS,
    )
  })
})

describe('moodReaction', () => {
  it('maps moods to bunny states', () => {
    expect(moodReaction('happy')?.state).toBe('happy')
    expect(moodReaction('calm')?.state).toBe('happy')
    expect(moodReaction('excited')?.state).toBe('excited')
    expect(moodReaction('okay')).toBeNull()
  })
  it('property: negative moods get a comfort-only line without medical words', () => {
    fc.assert(
      fc.property(fc.constantFrom(...LOW_MOODS), fc.double({ min: 0, max: 0.999999, noNaN: true }), (m, r) => {
        const x = moodReaction(m, () => r)!
        expect(x.state).toBe('sad')
        expect(x.line.length).toBeGreaterThan(0)
        expect(x.line).not.toMatch(DIAGNOSTIC_WORDS)
        expect(x.line).not.toMatch(MEDICAL)
      }),
      RUNS,
    )
  })
  it('property: positive moods always yield a line', () => {
    fc.assert(
      fc.property(fc.constantFrom<MoodId>('happy', 'calm', 'excited'), fc.double({ min: 0, max: 0.999999, noNaN: true }), (m, r) => {
        expect(moodReaction(m, () => r)!.line).toBeTruthy()
      }),
      RUNS,
    )
  })
})
