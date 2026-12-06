import { describe, expect, it } from 'vitest'
import {
  asNeededClientId,
  attachLogs,
  expandSchedule,
  groupMedicineHistory,
  scheduledClientId,
  type Medicine,
  type MedicineLog,
} from '../lib/medicines'

const medicineId = '123e4567-e89b-12d3-a456-426614174000'
const asNeededSuffix = '123e4567-e89b-12d3-a456-426614174999'
const timestamp = '2026-01-01T00:00:00.000Z'

const medicine: Medicine = {
  id: medicineId,
  name: 'Morning routine',
  kind: 'medicine',
  scheduleMode: 'scheduled',
  times: ['08:00'],
  status: 'active',
  date: null,
  clientId: null,
  createdAt: timestamp,
  updatedAt: timestamp,
}

const persistedLog = (
  overrides: Partial<MedicineLog> & Pick<MedicineLog, 'id'>,
): MedicineLog => {
  const { id, ...rest } = overrides
  return {
    id,
    medicineId,
    date: '2026-01-03',
    clientId: scheduledClientId(medicineId, '2026-01-03', '08:00'),
    scheduledTime: '08:00',
    status: 'taken',
    loggedAt: '2026-01-03T08:05:00.000Z',
    createdAt: '2026-01-03T08:05:01.000Z',
    updatedAt: '2026-01-03T08:05:01.000Z',
    ...rest,
  }
}

describe('medicine log client ids', () => {
  it('uses the exact stable 66-character scheduled format', () => {
    const first = scheduledClientId(medicineId, '2026-01-03', '08:00')
    const second = scheduledClientId(medicineId, '2026-01-03', '08:00')

    expect(first).toBe(`medicine-log:${medicineId}:2026-01-03:08:00`)
    expect(first).toHaveLength(66)
    expect(second).toBe(first)
    expect(scheduledClientId(medicineId, '2026-01-03', '08:01')).not.toBe(first)
  })

  it('uses the exact 96-character as-needed format and enforces the shared maximum', () => {
    const first = asNeededClientId(medicineId, asNeededSuffix)
    const secondSuffix = '123e4567-e89b-12d3-a456-426614174998'

    expect(first).toBe(`medicine-log:${medicineId}:as-needed:${asNeededSuffix}`)
    expect(first).toHaveLength(96)
    expect(asNeededClientId(medicineId, asNeededSuffix)).toBe(first)
    expect(asNeededClientId(medicineId, secondSuffix)).not.toBe(first)
    expect(() => asNeededClientId(medicineId, `${asNeededSuffix}0`))
      .toThrow(/at most 96 characters/)
  })
})

describe('medicine log attachment', () => {
  it('attaches the latest exact scheduled log and retains its persisted identity', () => {
    const due = expandSchedule([medicine], '2026-01-03', '2026-01-04')
    const older = persistedLog({
      id: '123e4567-e89b-12d3-a456-426614174001',
      loggedAt: '2026-01-03T08:05:00.000Z',
    })
    const latest = persistedLog({
      id: '123e4567-e89b-12d3-a456-426614174002',
      loggedAt: '2026-01-03T09:05:00.000Z',
      createdAt: '2026-01-03T09:05:01.000Z',
      updatedAt: '2026-01-03T09:05:01.000Z',
      status: 'skipped',
    })

    const forward = attachLogs(due, [older, latest])
    const reverse = attachLogs(due, [latest, older])

    expect(forward[0].log).toBe(latest)
    expect(reverse[0].log).toBe(latest)
    expect(forward[0].log).toMatchObject({
      id: latest.id,
      clientId: due[0].key,
      status: 'skipped',
    })
    expect(forward[1].log).toBeNull()
  })

  it('ignores unmatched, inconsistent, and as-needed keys without mutating either input', () => {
    const due = expandSchedule([medicine], '2026-01-03', '2026-01-03')
    const asNeeded = persistedLog({
      id: '123e4567-e89b-12d3-a456-426614174003',
      clientId: asNeededClientId(medicineId, asNeededSuffix),
      loggedAt: '2026-01-03T11:00:00.000Z',
    })
    const inconsistentTuple = persistedLog({
      id: '123e4567-e89b-12d3-a456-426614174004',
      clientId: due[0].key,
      scheduledTime: '09:00',
      loggedAt: '2026-01-03T12:00:00.000Z',
    })
    const unmatched = persistedLog({
      id: '123e4567-e89b-12d3-a456-426614174005',
      medicineId: '123e4567-e89b-12d3-a456-426614174111',
      clientId: scheduledClientId(
        '123e4567-e89b-12d3-a456-426614174111',
        '2026-01-03',
        '08:00',
      ),
    })
    const logs = [asNeeded, inconsistentTuple, unmatched]
    const dueBefore = due.map((occurrence) => ({ ...occurrence }))
    const logsBefore = logs.map((log) => ({ ...log }))

    const attached = attachLogs(due, logs)

    expect(attached[0].log).toBeNull()
    expect(attached).not.toBe(due)
    expect(attached[0]).not.toBe(due[0])
    expect(due).toEqual(dueBefore)
    expect(logs).toEqual(logsBefore)
  })
})

describe('medicine log history grouping', () => {
  it('groups dates descending with deterministic newest-first ordering inside each day', () => {
    const oldestDate = persistedLog({
      id: '123e4567-e89b-12d3-a456-426614174010',
      date: '2026-01-02',
      clientId: scheduledClientId(medicineId, '2026-01-02', '08:00'),
      loggedAt: '2026-01-02T12:00:00.000Z',
    })
    const earlierInDay = persistedLog({
      id: '123e4567-e89b-12d3-a456-426614174011',
      loggedAt: '2026-01-03T08:00:00.000Z',
    })
    const tiedFirst = persistedLog({
      id: '123e4567-e89b-12d3-a456-426614174012',
      clientId: asNeededClientId(
        medicineId,
        '123e4567-e89b-12d3-a456-426614174912',
      ),
      scheduledTime: undefined,
      loggedAt: '2026-01-03T10:00:00.000Z',
      createdAt: '2026-01-03T10:00:01.000Z',
      updatedAt: '2026-01-03T10:00:02.000Z',
    })
    const tiedSecond = persistedLog({
      id: '123e4567-e89b-12d3-a456-426614174013',
      loggedAt: tiedFirst.loggedAt,
      createdAt: tiedFirst.createdAt,
      updatedAt: tiedFirst.updatedAt,
    })
    const logs = [earlierInDay, oldestDate, tiedSecond, tiedFirst]
    const before = logs.map((log) => ({ ...log }))

    const history = groupMedicineHistory(logs)

    expect([...history.keys()]).toEqual(['2026-01-03', '2026-01-02'])
    expect(history.get('2026-01-03')?.map(({ id }) => id)).toEqual([
      tiedFirst.id,
      tiedSecond.id,
      earlierInDay.id,
    ])
    expect(history.get('2026-01-02')).toEqual([oldestDate])
    expect(logs).toEqual(before)
  })
})
