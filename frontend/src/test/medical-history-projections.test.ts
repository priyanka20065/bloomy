import { describe, expect, it } from 'vitest'
import {
  filterMedicalHistory,
  groupMedicalCategories,
  historySummaries,
  sortMedicalTimeline,
  type HistoryQuery,
  type MedicalHistoryRecord,
} from '../lib/medicalHistory'

const record = (overrides: Partial<MedicalHistoryRecord> = {}): MedicalHistoryRecord => ({
  id: 'entry',
  kind: 'other',
  title: 'History entry',
  archived: false,
  source: 'user_entered',
  date: null,
  clientId: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
})

const query = (overrides: Partial<HistoryQuery> = {}): HistoryQuery => ({
  text: '',
  kind: null,
  status: null,
  archived: null,
  tag: null,
  ...overrides,
})

const ids = (items: readonly MedicalHistoryRecord[]): string[] => items.map((item) => item.id)

describe('filterMedicalHistory', () => {
  const items = [
    record({ id: 'title', title: 'Migraine history' }),
    record({ id: 'clinician', clinician: 'Dr Rivera' }),
    record({ id: 'place', place: 'Community Clinic' }),
    record({ id: 'notes', notes: 'Monitor IRON results' }),
    record({ id: 'tag', tags: ['Seasonal'] }),
  ]

  it('searches title, clinician, place, notes, and tags case-insensitively', () => {
    expect(ids(filterMedicalHistory(items, query({ text: '  MIGRAINE ' })))).toEqual(['title'])
    expect(ids(filterMedicalHistory(items, query({ text: 'rivera' })))).toEqual(['clinician'])
    expect(ids(filterMedicalHistory(items, query({ text: 'CLINIC' })))).toEqual(['place'])
    expect(ids(filterMedicalHistory(items, query({ text: 'iron' })))).toEqual(['notes'])
    expect(ids(filterMedicalHistory(items, query({ text: 'season' })))).toEqual(['tag'])
    expect(ids(filterMedicalHistory(items, query({ text: '   ' })))).toEqual(ids(items))
  })

  it('combines kind, status, archive, and exact-tag filters conjunctively', () => {
    const candidates = [
      record({ id: 'match', kind: 'condition', status: 'active', tags: ['cardio'] }),
      record({ id: 'wrong-kind', kind: 'allergy', status: 'active', tags: ['cardio'] }),
      record({ id: 'wrong-status', kind: 'condition', status: 'resolved', tags: ['cardio'] }),
      record({ id: 'archived', kind: 'condition', status: 'active', archived: true, tags: ['cardio'] }),
      record({ id: 'wrong-tag', kind: 'condition', status: 'active', tags: ['neurology'] }),
    ]

    const selected = query({
      kind: 'condition',
      status: 'active',
      archived: false,
      tag: 'cardio',
    })
    expect(ids(filterMedicalHistory(candidates, selected))).toEqual(['match'])
    expect(filterMedicalHistory(candidates, { ...selected, tag: 'Cardio' })).toEqual([])
    expect(ids(filterMedicalHistory(candidates, { ...selected, archived: true }))).toEqual(['archived'])
  })
})

describe('sortMedicalTimeline', () => {
  it('sorts mixed exact, year-only, and undated records with stable documented ties', () => {
    const items = [
      record({ id: 'undated-b', createdAt: '2026-01-01T00:00:00.000Z' }),
      record({ id: 'year-2025', year: 2025, createdAt: '2099-01-01T00:00:00.000Z' }),
      record({ id: 'exact-2025-b', date: '2025-06-01', createdAt: '2026-02-01T00:00:00.000Z' }),
      record({ id: 'exact-2026', date: '2026-01-01', createdAt: '2020-01-01T00:00:00.000Z' }),
      record({ id: 'exact-2025-new', date: '2025-06-01', createdAt: '2026-03-01T00:00:00.000Z' }),
      record({ id: 'undated-new', createdAt: '2027-01-01T00:00:00.000Z' }),
      record({ id: 'exact-2025-a', date: '2025-06-01', createdAt: '2026-02-01T00:00:00.000Z' }),
      record({ id: 'exact-2025-jan', date: '2025-01-01', createdAt: '2099-01-01T00:00:00.000Z' }),
      record({ id: 'year-2026', year: 2026, createdAt: '2099-01-01T00:00:00.000Z' }),
      record({ id: 'undated-a', createdAt: '2026-01-01T00:00:00.000Z' }),
    ]
    const originalOrder = ids(items)
    const sorted = sortMedicalTimeline(items)

    expect(ids(sorted)).toEqual([
      'exact-2026',
      'year-2026',
      'exact-2025-new',
      'exact-2025-a',
      'exact-2025-b',
      'exact-2025-jan',
      'year-2025',
      'undated-new',
      'undated-a',
      'undated-b',
    ])
    expect(sorted).not.toBe(items)
    expect(ids(items)).toEqual(originalOrder)
  })
})

describe('Medical History category and summary projections', () => {
  it('groups each non-archived record once in kind order and timeline order', () => {
    const items = [
      record({ id: 'allergy', kind: 'allergy', date: '2026-01-01' }),
      record({ id: 'condition-year', kind: 'condition', year: 2025 }),
      record({ id: 'procedure', kind: 'procedure', date: '2027-01-01' }),
      record({ id: 'condition-exact', kind: 'condition', date: '2025-06-01' }),
      record({ id: 'archived', kind: 'condition', date: '2028-01-01', archived: true }),
    ]
    const originalOrder = ids(items)
    const categories = groupMedicalCategories(items)

    expect([...categories.keys()]).toEqual(['condition', 'allergy', 'procedure'])
    expect(ids(categories.get('condition') ?? [])).toEqual(['condition-exact', 'condition-year'])
    expect(ids(categories.get('allergy') ?? [])).toEqual(['allergy'])
    expect(ids(categories.get('procedure') ?? [])).toEqual(['procedure'])
    expect([...categories.values()].flatMap(ids)).toEqual([
      'condition-exact',
      'condition-year',
      'allergy',
      'procedure',
    ])
    expect(ids(items)).toEqual(originalOrder)
  })

  it('selects only non-archived active conditions and all non-archived allergies', () => {
    const items = [
      record({ id: 'active', kind: 'condition', status: 'active' }),
      record({ id: 'allergy-resolved', kind: 'allergy', status: 'resolved' }),
      record({ id: 'ongoing', kind: 'condition', status: 'ongoing' }),
      record({ id: 'resolved', kind: 'condition', status: 'resolved' }),
      record({ id: 'archived-active', kind: 'condition', status: 'active', archived: true }),
      record({ id: 'allergy-unknown', kind: 'allergy', status: 'unknown' }),
      record({ id: 'archived-allergy', kind: 'allergy', archived: true }),
    ]
    const originalOrder = ids(items)
    const summaries = historySummaries(items)

    expect(ids(summaries.activeConditions)).toEqual(['active', 'ongoing'])
    expect(ids(summaries.allergies)).toEqual(['allergy-resolved', 'allergy-unknown'])
    expect(ids(items)).toEqual(originalOrder)
  })
})
