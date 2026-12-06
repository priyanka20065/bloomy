// Feature: phase-8-medical-care, Property 18: Related records remain references, never copies
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  RELATED_HEALTH_ROUTES,
  projectRelatedHealthRecords,
  type RelatedHealthLink,
  type RelatedHealthRecordType,
} from '../lib/medicalHistory'
import { LAB_TESTS } from '../lib/wellness'

const DAY_MS = 24 * 60 * 60 * 1_000
const LETTERS = [...'abcdefghijklmnopqrstuvwxyz']
const TYPE_ORDER: Readonly<Record<RelatedHealthRecordType, number>> = {
  lab_result: 0,
  appointment: 1,
  health_note: 2,
}
const LINK_KEYS = ['date', 'label', 'recordId', 'recordType', 'section', 'to']

interface GeneratedEntry {
  row: unknown
  expected: RelatedHealthLink | null
}

const wordArb = fc.array(fc.constantFrom(...LETTERS), {
  minLength: 1,
  maxLength: 16,
}).map((characters) => characters.join(''))

const phraseArb = fc.tuple(wordArb, fc.option(wordArb, { nil: null }))
  .map(([first, second]) => second === null ? first : `${first} ${second}`)

const isoDateArb: fc.Arbitrary<RelatedHealthLink['date']> = fc
  .integer({ min: -7_000, max: 12_000 })
  .map((day) => new Date(Date.UTC(2000, 0, 1) + day * DAY_MS)
    .toISOString()
    .slice(0, 10) as RelatedHealthLink['date'])

const hhmmArb = fc.tuple(
  fc.integer({ min: 0, max: 23 }),
  fc.integer({ min: 0, max: 59 }),
).map(([hour, minute]) => `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`)

const envelope = (
  type: string,
  id: string,
  date: unknown,
  data: unknown,
): Record<string, unknown> => ({
  id,
  type,
  clientId: null,
  date,
  data,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

const validLabArb: fc.Arbitrary<GeneratedEntry> = fc.record({
  id: fc.uuid(),
  date: isoDateArb,
  testIndex: fc.integer({ min: 0, max: LAB_TESTS.length - 1 }),
  value: fc.integer({ min: 0, max: 1_000_000 }).map((value) => value / 10),
  unit: phraseArb,
  sourcePayload: phraseArb,
}).map(({ id, date, testIndex, value, unit, sourcePayload }) => {
  const test = LAB_TESTS[testIndex]
  return {
    row: envelope('lab_result', id, date, {
      test: test.id,
      value,
      unit: `  ${unit}  `,
      notes: sourcePayload,
    }),
    expected: {
      recordId: id,
      recordType: 'lab_result',
      section: 'labs',
      label: `${test.label} lab result`,
      date,
      to: RELATED_HEALTH_ROUTES.labs,
    },
  }
})

const validAppointmentArb: fc.Arbitrary<GeneratedEntry> = fc.record({
  id: fc.uuid(),
  date: isoDateArb,
  doctor: phraseArb,
  time: fc.option(hhmmArb, { nil: null }),
  sourcePayload: phraseArb,
}).map(({ id, date, doctor, time, sourcePayload }) => ({
  row: envelope('appointment', id, date, {
    doctor: `  ${doctor}  `,
    ...(time === null ? {} : { time }),
    reason: sourcePayload,
  }),
  expected: {
    recordId: id,
    recordType: 'appointment',
    section: 'appointments',
    label: `Appointment with ${doctor}`,
    date,
    to: RELATED_HEALTH_ROUTES.appointments,
  },
}))

const noteHubArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.constant('pcos'),
  fc.constant('liver'),
  fc.constant('general'),
  fc.constant('legacy-hub'),
  fc.constant(undefined),
  fc.constant(null),
  fc.integer({ min: -2, max: 2 }),
)

const validHealthNoteArb: fc.Arbitrary<GeneratedEntry> = fc.record({
  id: fc.uuid(),
  date: isoDateArb,
  title: phraseArb,
  body: phraseArb,
  hub: noteHubArb,
  sourcePayload: phraseArb,
}).map(({ id, date, title, body, hub, sourcePayload }) => {
  const to = hub === 'pcos'
    ? RELATED_HEALTH_ROUTES.pcosNotes
    : hub === 'liver'
      ? RELATED_HEALTH_ROUTES.liverNotes
      : RELATED_HEALTH_ROUTES.healthNotesFallback
  return {
    row: envelope('health_note', id, date, {
      hub,
      title: `  ${title}  `,
      body: `  ${body}  `,
      privateSourceField: sourcePayload,
    }),
    expected: {
      recordId: id,
      recordType: 'health_note',
      section: 'notes',
      label: title,
      date,
      to,
    },
  }
})

const invalidLabArb: fc.Arbitrary<GeneratedEntry> = fc.record({
  id: fc.uuid(),
  date: isoDateArb,
  mode: fc.constantFrom(
    'unknown-test',
    'negative-value',
    'text-value',
    'blank-unit',
    'invalid-date',
    'blank-id',
    'array-data',
  ),
}).map(({ id, date, mode }) => {
  const data: unknown = mode === 'unknown-test'
    ? { test: 'not-a-lab-test', value: 10, unit: 'U/L' }
    : mode === 'negative-value'
      ? { test: 'alt', value: -1, unit: 'U/L' }
      : mode === 'text-value'
        ? { test: 'alt', value: '10', unit: 'U/L' }
        : mode === 'blank-unit'
          ? { test: 'alt', value: 10, unit: '   ' }
          : mode === 'array-data'
            ? []
            : { test: 'alt', value: 10, unit: 'U/L' }
  return {
    row: envelope(
      'lab_result',
      mode === 'blank-id' ? '   ' : id,
      mode === 'invalid-date' ? '2026-02-30' : date,
      data,
    ),
    expected: null,
  }
})

const invalidAppointmentArb: fc.Arbitrary<GeneratedEntry> = fc.record({
  id: fc.uuid(),
  date: isoDateArb,
  mode: fc.constantFrom(
    'blank-doctor',
    'invalid-time',
    'numeric-time',
    'invalid-date',
    'blank-id',
    'null-data',
  ),
}).map(({ id, date, mode }) => {
  const data: unknown = mode === 'blank-doctor'
    ? { doctor: '   ' }
    : mode === 'invalid-time'
      ? { doctor: 'Dr Green', time: '9:30' }
      : mode === 'numeric-time'
        ? { doctor: 'Dr Green', time: 930 }
        : mode === 'null-data'
          ? null
          : { doctor: 'Dr Green', time: '09:30' }
  return {
    row: envelope(
      'appointment',
      mode === 'blank-id' ? '' : id,
      mode === 'invalid-date' ? 'not-a-date' : date,
      data,
    ),
    expected: null,
  }
})

const invalidHealthNoteArb: fc.Arbitrary<GeneratedEntry> = fc.record({
  id: fc.uuid(),
  date: isoDateArb,
  mode: fc.constantFrom(
    'blank-title',
    'blank-body',
    'missing-body',
    'invalid-date',
    'blank-id',
    'primitive-data',
  ),
}).map(({ id, date, mode }) => {
  const data: unknown = mode === 'blank-title'
    ? { title: '  ', body: 'Body' }
    : mode === 'blank-body'
      ? { title: 'Title', body: '  ' }
      : mode === 'missing-body'
        ? { title: 'Title' }
        : mode === 'primitive-data'
          ? 'not-an-object'
          : { title: 'Title', body: 'Body' }
  return {
    row: envelope(
      'health_note',
      mode === 'blank-id' ? '  ' : id,
      mode === 'invalid-date' ? '2025-13-01' : date,
      data,
    ),
    expected: null,
  }
})

const unsupportedEntryArb: fc.Arbitrary<GeneratedEntry> = fc.record({
  id: fc.uuid(),
  date: isoDateArb,
  type: fc.constantFrom('medicine', 'medicine_log', 'vault_item', 'mood', 'unsupported'),
  payload: phraseArb,
}).map(({ id, date, type, payload }) => ({
  row: envelope(type, id, date, {
    test: 'alt',
    value: 10,
    unit: 'U/L',
    doctor: 'Dr Green',
    title: payload,
    body: payload,
  }),
  expected: null,
}))

const medicalHistoryEntryArb: fc.Arbitrary<GeneratedEntry> = fc.record({
  id: fc.uuid(),
  date: isoDateArb,
  title: phraseArb,
}).map(({ id, date, title }) => ({
  row: envelope('medical_history', id, date, {
    kind: 'condition',
    title,
    archived: false,
    source: 'user_entered',
  }),
  expected: null,
}))

const validEntryArb = fc.oneof(validLabArb, validAppointmentArb, validHealthNoteArb)
const malformedEntryArb = fc.oneof(invalidLabArb, invalidAppointmentArb, invalidHealthNoteArb)

const mixedRelatedRowsArb = fc.tuple(
  validLabArb,
  validAppointmentArb,
  validHealthNoteArb,
  fc.array(validEntryArb, { maxLength: 10 }),
  invalidLabArb,
  invalidAppointmentArb,
  invalidHealthNoteArb,
  fc.array(malformedEntryArb, { maxLength: 8 }),
  medicalHistoryEntryArb,
  unsupportedEntryArb,
  fc.array(unsupportedEntryArb, { maxLength: 4 }),
  fc.integer({ min: 0, max: 12 }),
).chain(([
  lab,
  appointment,
  note,
  extraValid,
  badLab,
  badAppointment,
  badNote,
  extraMalformed,
  medicalHistory,
  unsupported,
  extraUnsupported,
  duplicateIndex,
]) => {
  const valid = [lab, appointment, note, ...extraValid]
  const duplicate = valid[duplicateIndex % valid.length]
  const entries = [
    ...valid,
    { row: duplicate.row, expected: duplicate.expected },
    badLab,
    badAppointment,
    badNote,
    ...extraMalformed,
    medicalHistory,
    unsupported,
    ...extraUnsupported,
  ]
  return fc.shuffledSubarray(entries, {
    minLength: entries.length,
    maxLength: entries.length,
  })
})

const compareText = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0

const compareExpectedLinks = (left: RelatedHealthLink, right: RelatedHealthLink): number =>
  compareText(right.date, left.date) ||
  TYPE_ORDER[left.recordType] - TYPE_ORDER[right.recordType] ||
  compareText(left.label.toLowerCase(), right.label.toLowerCase()) ||
  compareText(left.label, right.label) ||
  compareText(left.recordId, right.recordId)

const expectedProjection = (entries: readonly GeneratedEntry[]): RelatedHealthLink[] => {
  const sorted = entries
    .flatMap((entry) => entry.expected === null ? [] : [entry.expected])
    .sort(compareExpectedLinks)
  const seen = new Set<string>()
  return sorted.filter((link) => {
    const key = `${link.recordType}\0${link.recordId}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

const deepFreeze = <T>(value: T): T => {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value
  for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested)
  return Object.freeze(value)
}

// **Validates: Requirements 8.18, 8.19, 8.20, 8.21, 8.22**
describe('Property 18: Related records remain references, never copies', () => {
  it('projects only valid owner links once in deterministic order without copying or mutation', () => {
    fc.assert(
      fc.property(mixedRelatedRowsArb, (entries) => {
        const rows = entries.map((entry) => entry.row)
        const rowReferences = [...rows]
        const rowsBefore = structuredClone(rows)
        deepFreeze(rows)

        const expected = expectedProjection(entries)
        const projected = projectRelatedHealthRecords(rows)
        const projectedFromReverse = projectRelatedHealthRecords([...rows].reverse())

        expect(projected).toStrictEqual(expected)
        expect(projectedFromReverse).toStrictEqual(expected)
        expect(rows).toStrictEqual(rowsBefore)
        rows.forEach((row, index) => expect(row).toBe(rowReferences[index]))

        const keys = projected.map((link) => `${link.recordType}\0${link.recordId}`)
        expect(new Set(keys).size).toBe(keys.length)

        for (const link of projected) {
          expect(Object.keys(link).sort()).toStrictEqual(LINK_KEYS)
          expect(link.recordType).not.toBe('medical_history')
          expect(link).not.toHaveProperty('type')
          expect(link).not.toHaveProperty('data')
          expect(link).not.toHaveProperty('payload')
          expect(link).not.toHaveProperty('create')
          expect(link).not.toHaveProperty('update')
          expect(link).not.toHaveProperty('delete')
          expect(link).not.toHaveProperty('remove')
          expect(link).not.toHaveProperty('write')
          expect(link).not.toHaveProperty('copy')
          expect(link).not.toHaveProperty('import')
          expect(link).not.toHaveProperty('action')
          expect(link.to).not.toContain(link.recordId)
          expect(link.to).not.toContain('?')
          expect(link.to).not.toContain('#')
        }
      }),
      { numRuns: 200, seed: 18_080_012 },
    )
    // 200 generated related-row sets; slow under full-suite load.
  }, 20_000)
})
