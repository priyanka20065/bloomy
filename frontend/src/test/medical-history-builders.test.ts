import { describe, expect, it } from 'vitest'
import {
  ALLERGY_SEVERITIES,
  HISTORY_KINDS,
  HISTORY_LIMITS,
  HISTORY_SOURCES,
  HISTORY_STATUSES,
  buildMedicalHistory,
  type MedicalHistoryData,
} from '../lib/medicalHistory'

const NOW = new Date(2026, 2, 12, 12, 0, 0)
const build = (input: Partial<MedicalHistoryData>, date: string | null = null) =>
  buildMedicalHistory(input, date, NOW)
const ok = (result: ReturnType<typeof buildMedicalHistory>) => {
  if ('error' in result) throw new Error(result.error)
  return result
}
const error = (result: ReturnType<typeof buildMedicalHistory>) =>
  'error' in result ? result.error : null
const unsafe = (value: unknown): Partial<MedicalHistoryData> => value as Partial<MedicalHistoryData>

describe('Medical History contracts', () => {
  it('exports the exact enum values and limits', () => {
    expect(HISTORY_KINDS).toEqual([
      'condition', 'allergy', 'procedure', 'surgery', 'hospitalization',
      'vaccination', 'injury', 'family_history', 'other',
    ])
    expect(HISTORY_STATUSES).toEqual(['active', 'resolved', 'ongoing', 'unknown'])
    expect(HISTORY_SOURCES).toEqual(['user_entered', 'profile_import'])
    expect(ALLERGY_SEVERITIES).toEqual(['mild', 'moderate', 'severe', 'unknown'])
    expect(HISTORY_LIMITS).toEqual({
      title: 160,
      clinician: 120,
      place: 200,
      notes: 5000,
      tags: 12,
      tag: 30,
      reaction: 1000,
      yearMin: 1000,
    })
  })
})

describe('buildMedicalHistory', () => {
  it('builds a minimal user-entered record with safe boolean defaults', () => {
    expect(ok(build({ kind: 'condition', title: '  Migraine history  ' }))).toEqual({
      date: null,
      data: {
        kind: 'condition',
        title: 'Migraine history',
        archived: false,
        source: 'user_entered',
      },
    })
  })

  it('canonicalizes documented fields while preserving user-entered notes and reactions', () => {
    const result = ok(build({
      kind: 'allergy',
      title: '  Pollen  ',
      status: 'unknown',
      year: 2020,
      dateUncertain: true,
      clinician: '  Dr Green  ',
      place: '  Community clinic  ',
      notes: '  spacing in notes stays  ',
      tags: ['  seasonal  ', 'spring'],
      archived: true,
      source: 'profile_import',
      reaction: '  spacing in reaction stays  ',
      severity: 'moderate',
    }))

    expect(result).toEqual({
      date: null,
      data: {
        kind: 'allergy',
        title: 'Pollen',
        status: 'unknown',
        year: 2020,
        dateUncertain: true,
        clinician: 'Dr Green',
        place: 'Community clinic',
        notes: '  spacing in notes stays  ',
        tags: ['seasonal', 'spring'],
        archived: true,
        source: 'profile_import',
        reaction: '  spacing in reaction stays  ',
        severity: 'moderate',
      },
    })
  })

  it('enforces exact dates, years, and their uncertainty relationship against the Local Day', () => {
    expect(ok(build({ kind: 'procedure', title: 'Check', dateUncertain: true }, '2026-03-12')).date).toBe('2026-03-12')
    expect(ok(build({ kind: 'procedure', title: 'Check', year: 2026, dateUncertain: true })).data.year).toBe(2026)

    expect(error(build({ kind: 'procedure', title: 'Check' }, '2026-02-30'))).toContain('date')
    expect(error(build({ kind: 'procedure', title: 'Check' }, '2026-03-13'))).toContain('date')
    expect(error(build({ kind: 'procedure', title: 'Check', year: 2026 }, '2026-03-12'))).toContain('year')
    expect(error(build({ kind: 'procedure', title: 'Check', year: 999 }))).toContain('year')
    expect(error(build({ kind: 'procedure', title: 'Check', year: 2027 }))).toContain('year')
    expect(error(build({ kind: 'procedure', title: 'Check', year: 2020.5 }))).toContain('year')
    expect(error(build({ kind: 'procedure', title: 'Check', dateUncertain: true }))).toContain('dateUncertain')
    expect(error(build(unsafe({ kind: 'procedure', title: 'Check', dateUncertain: 'yes' })))).toContain('dateUncertain')
  })

  it('enforces title, optional text, and tag boundaries with field-specific errors', () => {
    expect(ok(build({ kind: 'other', title: `  ${'t'.repeat(160)}  ` })).data.title).toHaveLength(160)
    expect(error(build({ kind: 'other', title: 't'.repeat(161) }))).toContain('title')
    expect(error(build(unsafe({ kind: 'other', title: 12 })))).toContain('title')

    for (const [field, maximum] of [
      ['clinician', HISTORY_LIMITS.clinician],
      ['place', HISTORY_LIMITS.place],
      ['notes', HISTORY_LIMITS.notes],
    ] as const) {
      expect(error(build({ kind: 'other', title: 'Entry', [field]: 'x'.repeat(maximum + 1) }))).toContain(field)
      expect(error(build(unsafe({ kind: 'other', title: 'Entry', [field]: 7 })))).toContain(field)
    }

    expect(ok(build({
      kind: 'other',
      title: 'Entry',
      tags: Array.from({ length: 12 }, (_, index) => ` tag-${index} `),
    })).data.tags).toHaveLength(12)
    expect(error(build({ kind: 'other', title: 'Entry', tags: Array.from({ length: 13 }, (_, index) => `tag-${index}`) }))).toContain('tags')
    expect(error(build({ kind: 'other', title: 'Entry', tags: [''] }))).toContain('tags')
    expect(error(build({ kind: 'other', title: 'Entry', tags: ['x'.repeat(31)] }))).toContain('tags')
    expect(error(build({ kind: 'other', title: 'Entry', tags: ['repeat', '  repeat  '] }))).toContain('tags')
  })

  it('accepts allergy fields only for allergies and preserves reaction content', () => {
    expect(ok(build({
      kind: 'allergy',
      title: 'Entry',
      reaction: ' '.repeat(2) + 'rash' + ' '.repeat(2),
      severity: 'severe',
    })).data.reaction).toBe('  rash  ')
    expect(error(build({ kind: 'allergy', title: 'Entry', reaction: 'x'.repeat(1001) }))).toContain('reaction')
    expect(error(build(unsafe({ kind: 'allergy', title: 'Entry', severity: 'critical' })))).toContain('severity')
    expect(error(build({ kind: 'condition', title: 'Entry', reaction: 'rash' }))).toContain('reaction')
    expect(error(build({ kind: 'condition', title: 'Entry', severity: 'mild' }))).toContain('severity')
    expect(error(build(unsafe({ kind: 'condition', title: 'Entry', reaction: null })))).toContain('reaction')
  })

  it('rejects invalid required enums and booleans by field name', () => {
    expect(error(build(unsafe({ title: 'Entry' })))).toContain('kind')
    expect(error(build(unsafe({ kind: 'diagnosis', title: 'Entry' })))).toContain('kind')
    expect(error(build(unsafe({ kind: 'condition', title: 'Entry', status: 'inactive' })))).toContain('status')
    expect(error(build(unsafe({ kind: 'condition', title: 'Entry', source: 'manual' })))).toContain('source')
    expect(error(build(unsafe({ kind: 'condition', title: 'Entry', archived: 'false' })))).toContain('archived')
  })
})
