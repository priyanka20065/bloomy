import { describe, expect, it } from 'vitest'
import {
  MEDICINE_IMPORT_CLIENT_ID_LIMIT,
  buildMedicineImport,
  configureMedicineImport,
  fnv1a32,
  medicineImportClientId,
  medicineImportResponseMatches,
  normalizeName,
  partitionMedicineImport,
  planMedicineImport,
  resolveMedicineImportResponse,
  type Medicine,
  type MedicineImportConfiguration,
} from '../lib/medicines'

const timestamp = '2026-03-12T10:00:00.000Z'

const medicine = (overrides: Partial<Medicine> = {}): Medicine => ({
  id: '123e4567-e89b-12d3-a456-426614174000',
  name: 'Existing medicine',
  kind: 'medicine',
  scheduleMode: 'scheduled',
  times: ['08:00'],
  status: 'active',
  date: null,
  clientId: null,
  createdAt: timestamp,
  updatedAt: timestamp,
  ...overrides,
})

describe('medicine import normalization and candidate planning', () => {
  it('implements Normalized_Name and dependency-free UTF-8 FNV-1a', () => {
    expect(normalizeName(' \tFish\n   OIL  ')).toBe('fish oil')
    expect(fnv1a32('')).toBe('811c9dc5')
    expect(fnv1a32('hello')).toBe('4f9f2cab')
    expect(fnv1a32('é')).toBe('1e9de8c1')
  })

  it('partitions first candidates, active and archived matches, later duplicates, and invalid entries', () => {
    const profileNames = Object.freeze([
      '  Fish   Oil  ',
      '\tfish oil\n',
      ' Vitamin D ',
      'vitamin   d',
      ' Iron ',
      '   ',
      'x'.repeat(121),
      42,
    ] as readonly unknown[])
    const active = Object.freeze(medicine({
      id: '123e4567-e89b-12d3-a456-426614174002',
      name: 'IRON',
      status: 'active',
    }))
    const archived = Object.freeze(medicine({
      id: '123e4567-e89b-12d3-a456-426614174001',
      name: 'VITAMIN D',
      status: 'archived',
    }))
    const existing = Object.freeze([active, archived])

    const plan = partitionMedicineImport(profileNames, existing)

    expect(plan.report).toEqual({ candidates: 1, matched: 2, skipped: 2, invalid: 3 })
    expect(plan.candidates).toEqual([{
      sourceIndex: 0,
      name: 'Fish   Oil',
      normalizedName: 'fish oil',
    }])
    expect(plan.matched).toEqual([
      {
        sourceIndex: 2,
        name: 'Vitamin D',
        normalizedName: 'vitamin d',
        recordId: archived.id,
        reason: 'existing_record',
      },
      {
        sourceIndex: 4,
        name: 'Iron',
        normalizedName: 'iron',
        recordId: active.id,
        reason: 'existing_record',
      },
    ])
    expect(plan.skipped.map(({ sourceIndex, normalizedName, reason }) => ({
      sourceIndex,
      normalizedName,
      reason,
    }))).toEqual([
      { sourceIndex: 1, normalizedName: 'fish oil', reason: 'duplicate_profile_entry' },
      { sourceIndex: 3, normalizedName: 'vitamin d', reason: 'duplicate_profile_entry' },
    ])
    expect(plan.invalid.map(({ sourceIndex, reason }) => ({ sourceIndex, reason }))).toEqual([
      { sourceIndex: 5, reason: 'blank' },
      { sourceIndex: 6, reason: 'too_long' },
      { sourceIndex: 7, reason: 'not_text' },
    ])
    expect(planMedicineImport(profileNames, existing)).toEqual(plan.candidates)
  })

  it('repeated planning suppresses a candidate after that normalized name is persisted', () => {
    const profileNames = Object.freeze(['  Magnesium  ', 'MAGNESIUM'])
    const first = planMedicineImport(profileNames, [])
    const persisted = medicine({
      id: '123e4567-e89b-12d3-a456-426614174002',
      name: first[0].name,
      status: 'archived',
    })

    expect(first).toHaveLength(1)
    expect(planMedicineImport(profileNames, [persisted])).toEqual([])
    expect(partitionMedicineImport(profileNames, [persisted]).report).toEqual({
      candidates: 0,
      matched: 1,
      skipped: 1,
      invalid: 0,
    })
  })

  it('does not mutate the profile array or active and archived records', () => {
    const profileNames = Object.freeze(['  First  ', 'FIRST', 'Second'])
    const active = Object.freeze(medicine({
      id: '123e4567-e89b-12d3-a456-426614174010',
      name: 'Active',
    }))
    const archived = Object.freeze(medicine({
      id: '123e4567-e89b-12d3-a456-426614174011',
      name: 'Second',
      status: 'archived',
    }))
    const existing = Object.freeze([active, archived])
    const profileSnapshot = JSON.stringify(profileNames)
    const existingSnapshot = JSON.stringify(existing)

    partitionMedicineImport(profileNames, existing)

    expect(JSON.stringify(profileNames)).toBe(profileSnapshot)
    expect(JSON.stringify(existing)).toBe(existingSnapshot)
    expect(existing[0]).toBe(active)
    expect(existing[1]).toBe(archived)
  })
})

describe('configured medicine import mapping and deterministic ids', () => {
  it('maps only the profile name and explicit user configuration to canonical record input', () => {
    const candidate = planMedicineImport(['  Fish   Oil  '], [])[0]
    const times = Object.freeze(['20:00', '08:00', '08:00'] as const)
    const weekdays = Object.freeze([5, 1, 5] as const)
    const configuration = Object.freeze({
      kind: 'supplement',
      scheduleMode: 'scheduled',
      times,
      weekdays,
      startDate: '2026-03-01',
      endDate: '2026-04-01',
      prescribingClinician: '  Dr Green  ',
      reason: '  User supplied reason  ',
      note: ' User supplied note ',
      status: 'active',
    } satisfies MedicineImportConfiguration)
    const snapshot = JSON.stringify(configuration)

    const result = configureMedicineImport(candidate, configuration)
    expect(result).not.toHaveProperty('error')
    if ('error' in result) throw new Error(result.error)

    expect(result.data.date).toBe('2026-03-01')
    expect(result.data.data).toEqual({
      name: 'Fish   Oil',
      kind: 'supplement',
      scheduleMode: 'scheduled',
      status: 'active',
      times: ['08:00', '20:00'],
      weekdays: [1, 5],
      endDate: '2026-04-01',
      prescribingClinician: 'Dr Green',
      reason: 'User supplied reason',
      note: ' User supplied note ',
    })
    expect(JSON.stringify(configuration)).toBe(snapshot)
    expect(configuration.times).toBe(times)
    expect(configuration.weekdays).toBe(weekdays)
  })

  it('requires user kind, mode, status, start-date choice, and scheduled times without defaults', () => {
    const candidate = planMedicineImport(['Magnesium'], [])[0]
    const missingKind = buildMedicineImport({
      candidate,
      draft: {
        scheduleMode: 'as_needed',
        startDate: null,
        status: 'active',
      } as MedicineImportConfiguration,
    })
    const missingMode = buildMedicineImport({
      candidate,
      draft: {
        kind: 'supplement',
        startDate: null,
        status: 'active',
      } as MedicineImportConfiguration,
    })
    const missingStatus = buildMedicineImport({
      candidate,
      draft: {
        kind: 'supplement',
        scheduleMode: 'as_needed',
        startDate: null,
      } as MedicineImportConfiguration,
    })
    const missingStartDate = buildMedicineImport({
      candidate,
      draft: {
        kind: 'supplement',
        scheduleMode: 'as_needed',
        status: 'active',
      } as MedicineImportConfiguration,
    })
    const missingTimes = buildMedicineImport({
      candidate,
      draft: {
        kind: 'supplement',
        scheduleMode: 'scheduled',
        startDate: null,
        status: 'active',
      },
    })

    expect(missingKind).toEqual({ error: 'kind must be medicine or supplement' })
    expect(missingMode).toEqual({ error: 'scheduleMode must be scheduled or as_needed' })
    expect(missingStatus).toEqual({ error: 'status must be active or archived' })
    expect(missingStartDate).toEqual({
      error: 'date must be a valid ISO date (YYYY-MM-DD)',
    })
    expect(missingTimes).toEqual({
      error: 'times must be a list of 1 to 12 HH:mm values',
    })
  })

  it('invents no optional values for a minimally configured as-needed candidate', () => {
    const candidate = planMedicineImport(['Rescue item'], [])[0]
    const result = configureMedicineImport(candidate, {
      kind: 'medicine',
      scheduleMode: 'as_needed',
      startDate: null,
      status: 'active',
    })
    if ('error' in result) throw new Error(result.error)

    expect(result.data.data).toEqual({
      name: 'Rescue item',
      kind: 'medicine',
      scheduleMode: 'as_needed',
      status: 'active',
    })
    expect(result.data.data).not.toHaveProperty('times')
    expect(result.data.data).not.toHaveProperty('weekdays')
    expect(result.data.data).not.toHaveProperty('prescribingClinician')
    expect(result.data.data).not.toHaveProperty('reason')
    expect(result.data.data).not.toHaveProperty('note')
  })

  it('builds stable canonical primary and retry ids within the 64-character import limit', () => {
    const firstCandidate = planMedicineImport(['  Fish   Oil  '], [])[0]
    const equivalentCandidate = planMedicineImport(['FISH OIL'], [])[0]
    const setup: MedicineImportConfiguration = {
      kind: 'supplement',
      scheduleMode: 'scheduled',
      times: ['20:00', '08:00'],
      weekdays: [5, 1],
      startDate: null,
      status: 'active',
    }
    const equivalentSetup: MedicineImportConfiguration = {
      ...setup,
      times: ['08:00', '20:00'],
      weekdays: [1, 5],
    }

    const first = configureMedicineImport(firstCandidate, setup)
    const repeated = configureMedicineImport(equivalentCandidate, equivalentSetup)
    if ('error' in first) throw new Error(first.error)
    if ('error' in repeated) throw new Error(repeated.error)

    expect(first.data.clientId).toBe(
      medicineImportClientId(first.data.normalizedName, first.data.canonicalSetup),
    )
    expect(first.data.clientId).toBe(repeated.data.clientId)
    expect(first.data.clientId).toMatch(/^care-mi:[0-9a-f]{8}:[0-9a-f]{8}$/)
    expect(first.data.retryClientId).toMatch(
      /^care-mi:[0-9a-f]{8}:[0-9a-f]{8}:[0-9a-f]{8}$/,
    )
    expect(first.data.clientId.length).toBeLessThanOrEqual(MEDICINE_IMPORT_CLIENT_ID_LIMIT)
    expect(first.data.retryClientId.length).toBeLessThanOrEqual(
      MEDICINE_IMPORT_CLIENT_ID_LIMIT,
    )
    expect(configureMedicineImport(firstCandidate, setup)).toEqual(first)
  })
})

describe('medicine import idempotent-response collision handling', () => {
  it('accepts only a medicine response with the expected Normalized_Name', () => {
    const candidate = planMedicineImport(['Magnesium'], [])[0]
    const configured = configureMedicineImport(candidate, {
      kind: 'supplement',
      scheduleMode: 'as_needed',
      startDate: null,
      status: 'active',
    })
    if ('error' in configured) throw new Error(configured.error)
    const matching = { type: 'medicine', data: { name: '  MAGNESIUM  ' } }

    expect(medicineImportResponseMatches(configured.data, matching)).toBe(true)
    expect(resolveMedicineImportResponse(configured.data, matching, 'primary')).toEqual({
      outcome: 'matched',
      record: matching,
    })
    expect(medicineImportResponseMatches(configured.data, {
      type: 'medical_history',
      data: { name: 'Magnesium' },
    })).toBe(false)
    expect(medicineImportResponseMatches(configured.data, {
      type: 'medicine',
      data: { name: 'Different' },
    })).toBe(false)
  })

  it('retries one mismatch with the deterministic key, then skips without overwriting', () => {
    const candidate = planMedicineImport(['Magnesium'], [])[0]
    const configured = configureMedicineImport(candidate, {
      kind: 'supplement',
      scheduleMode: 'as_needed',
      startDate: null,
      status: 'active',
    })
    if ('error' in configured) throw new Error(configured.error)
    const collision = {
      id: 'unrelated-record',
      type: 'medicine',
      data: { name: 'Unrelated record', status: 'archived' },
    }
    const snapshot = JSON.stringify(collision)

    expect(resolveMedicineImportResponse(configured.data, collision, 'primary')).toEqual({
      outcome: 'retry',
      clientId: configured.data.retryClientId,
    })
    expect(resolveMedicineImportResponse(configured.data, collision, 'retry')).toEqual({
      outcome: 'skipped',
      reason: 'collision',
    })
    expect(JSON.stringify(collision)).toBe(snapshot)
  })
})
