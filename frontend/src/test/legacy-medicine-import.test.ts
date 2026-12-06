import { describe, expect, it } from 'vitest'
import {
  partitionMedicineImport,
  planLegacyLogs,
  type LegacyMedLog,
  type LegacyLogRejectionReason,
  type Medicine,
  type MedicineImportReport,
} from '../lib/medicines'
import type { RecordView } from '../lib/records'

const now = new Date('2026-03-11T12:00:00.000Z')
const scheduledMedicineId = '123e4567-e89b-12d3-a456-426614174000'
const asNeededMedicineId = '123e4567-e89b-12d3-a456-426614174001'
const scheduledLegacyId = '123e4567-e89b-12d3-a456-426614174010'
const asNeededLegacyId = '123e4567-e89b-12d3-a456-426614174011'

const medicine = (overrides: Partial<Medicine> = {}): Medicine => ({
  id: scheduledMedicineId,
  name: 'Morning medicine',
  kind: 'medicine',
  scheduleMode: 'scheduled',
  times: ['09:00'],
  weekdays: [0],
  status: 'active',
  date: '2026-03-11',
  clientId: null,
  createdAt: '2026-03-11T08:00:00.000Z',
  updatedAt: '2026-03-11T08:00:00.000Z',
  ...overrides,
})

const legacyLog = (
  overrides: Partial<RecordView<LegacyMedLog>> = {},
): RecordView<LegacyMedLog> => ({
  id: scheduledLegacyId,
  type: 'med_log',
  clientId: null,
  date: '2026-03-10',
  data: {
    name: 'Morning medicine',
    time: '21:45',
    status: 'taken',
  },
  createdAt: '2026-03-10T10:15:00+02:00',
  updatedAt: '2026-03-10T08:15:00.000Z',
  ...overrides,
})

describe('legacy medicine-log conversion planning', () => {
  it('maps a scheduled historical fact despite current time, weekday, and start-date mismatches', () => {
    const legacy = legacyLog({
      data: {
        name: '  MORNING\t  MEDICINE  ',
        time: '21:45',
        status: 'taken',
      },
    })

    const plan = planLegacyLogs([legacy], [medicine()], now)

    expect(plan.notImported).toEqual([])
    expect(plan.conversions).toEqual([{
      legacyRecordId: scheduledLegacyId,
      medicineId: scheduledMedicineId,
      date: '2026-03-10',
      clientId: `medicine-log:${scheduledMedicineId}:2026-03-10:21:45`,
      data: {
        medicineId: scheduledMedicineId,
        scheduledTime: '21:45',
        status: 'taken',
        loggedAt: '2026-03-10T08:15:00.000Z',
      },
    }])
  })

  it('maps as-needed logs with the legacy record UUID as a deterministic suffix', () => {
    const asNeeded = medicine({
      id: asNeededMedicineId,
      name: 'Rescue item',
      scheduleMode: 'as_needed',
      times: undefined,
      weekdays: undefined,
      date: null,
    })
    const legacy = legacyLog({
      id: asNeededLegacyId,
      data: { name: ' rescue   ITEM ', time: '14:05', status: 'skipped' },
      createdAt: '2026-03-10T15:05:00+01:00',
      updatedAt: '2026-03-10T14:05:00.000Z',
    })

    const first = planLegacyLogs([legacy], [asNeeded], now)
    const retry = planLegacyLogs([legacy], [asNeeded], now)

    expect(first).toEqual(retry)
    expect(first).toEqual({
      conversions: [{
        legacyRecordId: asNeededLegacyId,
        medicineId: asNeededMedicineId,
        date: '2026-03-10',
        clientId: `medicine-log:${asNeededMedicineId}:as-needed:${asNeededLegacyId}`,
        data: {
          medicineId: asNeededMedicineId,
          scheduledTime: '14:05',
          status: 'skipped',
          loggedAt: '2026-03-10T14:05:00.000Z',
        },
      }],
      notImported: [],
    })
  })

  it.each([
    ['invalid_name', legacyLog({ data: { name: '   ', time: '08:00', status: 'taken' } })],
    ['invalid_date', legacyLog({ date: '2026-02-30' })],
    ['invalid_time', legacyLog({ data: { name: 'Morning medicine', time: '8:00', status: 'taken' } })],
    ['unsupported_status', legacyLog({ data: { name: 'Morning medicine', time: '08:00', status: 'missed' } })],
    ['invalid_created_at', legacyLog({ createdAt: 'not-an-instant' })],
  ] satisfies readonly [LegacyLogRejectionReason, RecordView<LegacyMedLog>][]) (
    'reports %s without creating a conversion',
    (reason, legacy) => {
      expect(planLegacyLogs([legacy], [medicine()], now)).toEqual({
        conversions: [],
        notImported: [{ legacyRecordId: legacy.id, reason }],
      })
    },
  )

  it.each([
    [
      'invalid_medicine_id',
      legacyLog(),
      medicine({ id: 'not-a-medicine-uuid' }),
    ],
    [
      'invalid_legacy_record_id',
      legacyLog({
        id: 'not-a-legacy-uuid',
        data: { name: 'Rescue item', time: '08:00', status: 'taken' },
      }),
      medicine({
        id: asNeededMedicineId,
        name: 'Rescue item',
        scheduleMode: 'as_needed',
        times: undefined,
        weekdays: undefined,
      }),
    ],
  ] satisfies readonly [
    LegacyLogRejectionReason,
    RecordView<LegacyMedLog>,
    Medicine,
  ][])('reports %s after matching a record', (reason, legacy, matchingMedicine) => {
    expect(planLegacyLogs([legacy], [matchingMedicine], now)).toEqual({
      conversions: [],
      notImported: [{ legacyRecordId: legacy.id, reason }],
    })
  })

  it('reports unmatched normalized names separately from invalid fields', () => {
    const legacy = legacyLog({
      data: { name: 'Different medicine', time: '08:00', status: 'taken' },
    })

    expect(planLegacyLogs([legacy], [medicine()], now)).toEqual({
      conversions: [],
      notImported: [{ legacyRecordId: legacy.id, reason: 'unmatched_name' }],
    })
  })

  it('rejects future dates and timestamps beyond five minutes but accepts the boundary', () => {
    const futureDate = legacyLog({
      id: '123e4567-e89b-12d3-a456-426614174012',
      date: '2099-01-01',
    })
    const futureCreatedAt = legacyLog({
      id: '123e4567-e89b-12d3-a456-426614174013',
      createdAt: new Date(now.getTime() + 5 * 60_000 + 1).toISOString(),
    })
    const boundary = legacyLog({
      id: '123e4567-e89b-12d3-a456-426614174014',
      createdAt: new Date(now.getTime() + 5 * 60_000).toISOString(),
    })

    const plan = planLegacyLogs(
      [futureDate, futureCreatedAt, boundary],
      [medicine()],
      now,
    )

    expect(plan.notImported).toEqual([
      { legacyRecordId: futureDate.id, reason: 'future_date' },
      { legacyRecordId: futureCreatedAt.id, reason: 'future_created_at' },
    ])
    expect(plan.conversions).toHaveLength(1)
    expect(plan.conversions[0].legacyRecordId).toBe(boundary.id)
    expect(plan.conversions[0].data.loggedAt).toBe('2026-03-11T12:05:00.000Z')
  })

  it('keeps created, matched, skipped, and not-imported report counts distinct', () => {
    const profileNames = Object.freeze([
      'New item',
      '  MORNING   MEDICINE ',
      'NEW ITEM',
    ])
    const profilePlan = partitionMedicineImport(profileNames, [medicine()])
    const convertible = legacyLog()
    const rejected = legacyLog({
      id: '123e4567-e89b-12d3-a456-426614174015',
      data: { name: 'No matching medicine', time: '08:00', status: 'taken' },
    })
    const legacyPlan = planLegacyLogs([convertible, rejected], [medicine()], now)

    // This completed-import example assumes every planned candidate was created successfully.
    const report = {
      created: profilePlan.candidates.length,
      matched: profilePlan.matched.length,
      skipped: profilePlan.skipped.length,
      notImported: legacyPlan.notImported.length,
    } satisfies MedicineImportReport

    expect(profilePlan.report).toEqual({
      candidates: 1,
      matched: 1,
      skipped: 1,
      invalid: 0,
    })
    expect(legacyPlan.conversions.map(({ legacyRecordId }) => legacyRecordId)).toEqual([
      convertible.id,
    ])
    expect(legacyPlan.notImported).toEqual([
      { legacyRecordId: rejected.id, reason: 'unmatched_name' },
    ])
    expect(report).toEqual({ created: 1, matched: 1, skipped: 1, notImported: 1 })
  })

  it('does not mutate legacy records, their data, the medicine, or either source array', () => {
    const frozenLegacy = Object.freeze(legacyLog({
      data: Object.freeze({
        name: ' MORNING   MEDICINE ',
        time: '21:45',
        status: 'taken',
      }),
    }))
    const frozenMedicine = Object.freeze(medicine())
    const legacy = Object.freeze([frozenLegacy])
    const medicines = Object.freeze([frozenMedicine])
    const legacySnapshot = JSON.stringify(legacy)
    const medicinesSnapshot = JSON.stringify(medicines)

    const first = planLegacyLogs(legacy, medicines, now)
    const retry = planLegacyLogs(legacy, medicines, now)

    expect(retry).toEqual(first)
    expect(JSON.stringify(legacy)).toBe(legacySnapshot)
    expect(JSON.stringify(medicines)).toBe(medicinesSnapshot)
    expect(legacy[0]).toBe(frozenLegacy)
    expect(legacy[0].data).toBe(frozenLegacy.data)
    expect(medicines[0]).toBe(frozenMedicine)
  })
})
