import { describe, expect, it } from 'vitest'
import {
  HISTORY_IMPORT_CLIENT_ID_LIMIT,
  fnv1a32,
  historyImportClientId,
  historyImportResponseMatches,
  normalizeName,
  planHistoryImport,
  resolveHistoryImportResponse,
  type HistoryImportProfile,
  type MedicalHistoryRecord,
} from '../lib/medicalHistory'

const record = (overrides: Partial<MedicalHistoryRecord> = {}): MedicalHistoryRecord => ({
  id: 'history-entry',
  kind: 'condition',
  title: 'History entry',
  status: 'unknown',
  archived: false,
  source: 'user_entered',
  date: null,
  clientId: null,
  createdAt: '2026-03-12T10:00:00.000Z',
  updatedAt: '2026-03-12T10:00:00.000Z',
  ...overrides,
})

describe('History import normalization and deterministic hashes', () => {
  it('implements Normalized_Name and UTF-8 FNV-1a without a dependency', () => {
    expect(normalizeName(' \tSeasonal\n  ALLERGY  ')).toBe('seasonal allergy')
    expect(fnv1a32('')).toBe('811c9dc5')
    expect(fnv1a32('hello')).toBe('4f9f2cab')
    expect(fnv1a32('é')).toBe('1e9de8c1')
  })

  it('builds stable kind-specific primary and retry ids below 64 characters', () => {
    const first = planHistoryImport({ conditions: ['  Migraine  '] }, []).created[0]
    const repeated = planHistoryImport({ conditions: ['Migraine'] }, []).created[0]

    expect(first.clientId).toBe(historyImportClientId('condition', 'migraine'))
    expect(first.clientId).toBe('care-hi:condition:df74c385')
    expect(first.clientId).toBe(repeated.clientId)
    expect(first.retryClientId).toBe(
      `${first.clientId}:${fnv1a32(`retry\0${first.canonicalInput}`)}`,
    )
    expect(first.retryClientId).toBe(repeated.retryClientId)
    expect(first.clientId.length).toBeLessThanOrEqual(HISTORY_IMPORT_CLIENT_ID_LIMIT)
    expect(first.retryClientId.length).toBeLessThanOrEqual(HISTORY_IMPORT_CLIENT_ID_LIMIT)
    expect(historyImportClientId('allergy', 'migraine')).not.toBe(first.clientId)
  })
})

describe('planHistoryImport', () => {
  it('maps exact defaults and partitions matches, duplicates, and invalid entries by kind', () => {
    const profile = {
      conditions: [
        '  Migraine   history  ',
        'migraine history',
        '  Pollen  ',
        '   ',
        'x'.repeat(161),
        42,
      ],
      allergies: [' Pollen ', '\tPOLLEN\n', 'Migraine history'],
    } satisfies HistoryImportProfile
    const existing = [
      record({ id: 'archived-pollen', kind: 'condition', title: 'pOlLeN', archived: true }),
    ]

    const plan = planHistoryImport(profile, existing)

    expect(plan.report).toEqual({ created: 3, matched: 1, skipped: 2, invalid: 3 })
    expect(plan.created.map(({ kind, title, normalizedTitle }) => ({
      kind,
      title,
      normalizedTitle,
    }))).toEqual([
      { kind: 'condition', title: 'Migraine   history', normalizedTitle: 'migraine history' },
      { kind: 'allergy', title: 'Pollen', normalizedTitle: 'pollen' },
      { kind: 'allergy', title: 'Migraine history', normalizedTitle: 'migraine history' },
    ])
    expect(plan.created[0].data).toEqual({
      kind: 'condition',
      title: 'Migraine   history',
      status: 'unknown',
      archived: false,
      source: 'profile_import',
    })
    expect(plan.created[1].data).toEqual({
      kind: 'allergy',
      title: 'Pollen',
      status: 'unknown',
      archived: false,
      source: 'profile_import',
      severity: 'unknown',
    })
    expect(plan.created.every((entry) => entry.date === null)).toBe(true)
    expect(plan.matched).toEqual([
      expect.objectContaining({
        kind: 'condition',
        normalizedTitle: 'pollen',
        recordId: 'archived-pollen',
        reason: 'existing_record',
      }),
    ])
    expect(plan.skipped.map((entry) => [entry.kind, entry.normalizedTitle, entry.reason])).toEqual([
      ['condition', 'migraine history', 'duplicate_profile_entry'],
      ['allergy', 'pollen', 'duplicate_profile_entry'],
    ])
    expect(plan.invalid.map((entry) => entry.reason)).toEqual(['blank', 'too_long', 'not_text'])
  })

  it('is idempotent when planned records become existing records', () => {
    const profile = Object.freeze({
      conditions: Object.freeze([' Asthma ']),
      allergies: Object.freeze(['Peanuts']),
    })
    const first = planHistoryImport(profile, [])
    const persisted = first.created.map((candidate, index) => record({
      ...candidate.data,
      id: `persisted-${index}`,
      clientId: candidate.clientId,
      archived: index === 0,
    }))

    const repeated = planHistoryImport(profile, persisted)

    expect(first.report).toEqual({ created: 2, matched: 0, skipped: 0, invalid: 0 })
    expect(repeated.created).toEqual([])
    expect(repeated.report).toEqual({ created: 0, matched: 2, skipped: 0, invalid: 0 })
    expect(repeated.matched.map((entry) => entry.recordId)).toEqual(['persisted-0', 'persisted-1'])
  })

  it('does not mutate profile arrays or active/archived existing records', () => {
    const conditions = Object.freeze(['  First  ', 'FIRST'])
    const allergies = Object.freeze(['Second'])
    const profile = Object.freeze({ conditions, allergies })
    const existingRecord = Object.freeze(record({ id: 'existing', archived: true }))
    const existing = Object.freeze([existingRecord])
    const beforeProfile = JSON.stringify(profile)
    const beforeExisting = JSON.stringify(existing)

    planHistoryImport(profile, existing)

    expect(JSON.stringify(profile)).toBe(beforeProfile)
    expect(JSON.stringify(existing)).toBe(beforeExisting)
    expect(profile.conditions).toBe(conditions)
    expect(profile.allergies).toBe(allergies)
    expect(existing[0]).toBe(existingRecord)
  })
})

describe('History import idempotent-response collision handling', () => {
  it('accepts only matching type, kind, and Normalized_Name', () => {
    const candidate = planHistoryImport({ conditions: ['Asthma'] }, []).created[0]
    const matching = {
      type: 'medical_history',
      data: { kind: 'condition', title: '  ASTHMA  ' },
    }

    expect(historyImportResponseMatches(candidate, matching)).toBe(true)
    expect(resolveHistoryImportResponse(candidate, matching, 'primary')).toEqual({
      outcome: 'matched',
      record: matching,
    })
    expect(historyImportResponseMatches(candidate, {
      type: 'medicine',
      data: { kind: 'condition', title: 'Asthma' },
    })).toBe(false)
    expect(historyImportResponseMatches(candidate, {
      type: 'medical_history',
      data: { kind: 'allergy', title: 'Asthma' },
    })).toBe(false)
    expect(historyImportResponseMatches(candidate, {
      type: 'medical_history',
      data: { kind: 'condition', title: 'Different' },
    })).toBe(false)
  })

  it('retries one mismatch with the deterministic suffix, then skips without an overwrite action', () => {
    const candidate = planHistoryImport({ allergies: ['Pollen'] }, []).created[0]
    const mismatchedRecord = {
      type: 'medical_history',
      data: { kind: 'allergy', title: 'Unrelated record' },
    }
    const snapshot = JSON.stringify(mismatchedRecord)

    expect(resolveHistoryImportResponse(candidate, mismatchedRecord, 'primary')).toEqual({
      outcome: 'retry',
      clientId: candidate.retryClientId,
    })
    expect(resolveHistoryImportResponse(candidate, mismatchedRecord, 'retry')).toEqual({
      outcome: 'skipped',
      reason: 'collision',
    })
    expect(JSON.stringify(mismatchedRecord)).toBe(snapshot)
  })
})
