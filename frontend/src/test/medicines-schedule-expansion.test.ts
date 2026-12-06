import { describe, expect, it } from 'vitest'
import {
  expandSchedule,
  upcomingWindowBounds,
  type Medicine,
} from '../lib/medicines'

const timestamp = '2026-01-01T00:00:00.000Z'

const medicine = (
  overrides: Partial<Medicine> & Pick<Medicine, 'id' | 'name'>,
): Medicine => ({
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

describe('medicine schedule expansion', () => {
  it('emits every unique stored time on matching weekdays inside inclusive medicine bounds', () => {
    const item = medicine({
      id: '123e4567-e89b-12d3-a456-426614174001',
      name: 'Morning routine',
      date: '2024-03-09',
      endDate: '2024-03-12',
      weekdays: [0, 2],
      times: ['18:00', '08:00', '08:00'],
    })

    const due = expandSchedule([item], '2024-03-08', '2024-03-13')

    expect(due.map(({ date, time, key }) => ({ date, time, key }))).toEqual([
      {
        date: '2024-03-10',
        time: '08:00',
        key: `medicine-log:${item.id}:2024-03-10:08:00`,
      },
      {
        date: '2024-03-10',
        time: '18:00',
        key: `medicine-log:${item.id}:2024-03-10:18:00`,
      },
      {
        date: '2024-03-12',
        time: '08:00',
        key: `medicine-log:${item.id}:2024-03-12:08:00`,
      },
      {
        date: '2024-03-12',
        time: '18:00',
        key: `medicine-log:${item.id}:2024-03-12:18:00`,
      },
    ])
    expect(due.every((occurrence) =>
      occurrence.log === null && occurrence.elapsed === false && occurrence.medicineName === item.name,
    )).toBe(true)
  })

  it('supports independent optional start and end bounds and excludes archived or as-needed medicines', () => {
    const endOnly = medicine({
      id: '123e4567-e89b-12d3-a456-426614174002',
      name: 'End only',
      endDate: '2026-01-02',
    })
    const startOnly = medicine({
      id: '123e4567-e89b-12d3-a456-426614174003',
      name: 'Start only',
      date: '2026-01-03',
    })
    const archived = medicine({
      id: '123e4567-e89b-12d3-a456-426614174004',
      name: 'Archived',
      status: 'archived',
    })
    const asNeeded = medicine({
      id: '123e4567-e89b-12d3-a456-426614174005',
      name: 'As needed',
      scheduleMode: 'as_needed',
      times: undefined,
    })

    const due = expandSchedule(
      [endOnly, startOnly, archived, asNeeded],
      '2026-01-01',
      '2026-01-04',
    )

    expect(due.filter(({ medicineId }) => medicineId === endOnly.id).map(({ date }) => date))
      .toEqual(['2026-01-01', '2026-01-02'])
    expect(due.filter(({ medicineId }) => medicineId === startOnly.id).map(({ date }) => date))
      .toEqual(['2026-01-03', '2026-01-04'])
    expect(due.some(({ medicineId }) => medicineId === archived.id || medicineId === asNeeded.id))
      .toBe(false)
  })

  it('sorts by date, time, normalized name, then medicine id without mutating input order', () => {
    const inputs = [
      medicine({ id: '123e4567-e89b-12d3-a456-426614174005', name: 'Zulu', times: ['07:00'] }),
      medicine({ id: '123e4567-e89b-12d3-a456-426614174002', name: 'ALPHA' }),
      medicine({ id: '123e4567-e89b-12d3-a456-426614174001', name: 'alpha' }),
      medicine({ id: '123e4567-e89b-12d3-a456-426614174004', name: 'apple' }),
      medicine({ id: '123e4567-e89b-12d3-a456-426614174003', name: 'Banana' }),
    ]
    const originalIds = inputs.map(({ id }) => id)

    const due = expandSchedule(inputs, '2026-01-01', '2026-01-02')

    expect(due.map(({ date, time, medicineName, medicineId }) =>
      [date, time, medicineName, medicineId.slice(-3)],
    )).toEqual([
      ['2026-01-01', '07:00', 'Zulu', '005'],
      ['2026-01-01', '08:00', 'alpha', '001'],
      ['2026-01-01', '08:00', 'ALPHA', '002'],
      ['2026-01-01', '08:00', 'apple', '004'],
      ['2026-01-01', '08:00', 'Banana', '003'],
      ['2026-01-02', '07:00', 'Zulu', '005'],
      ['2026-01-02', '08:00', 'alpha', '001'],
      ['2026-01-02', '08:00', 'ALPHA', '002'],
      ['2026-01-02', '08:00', 'apple', '004'],
      ['2026-01-02', '08:00', 'Banana', '003'],
    ])
    expect(inputs.map(({ id }) => id)).toEqual(originalIds)
  })

  it('defensively keeps one occurrence per exact key after deterministic sorting', () => {
    const id = '123e4567-e89b-12d3-a456-426614174006'
    const due = expandSchedule([
      medicine({ id, name: 'Zulu duplicate', times: ['08:00', '08:00'] }),
      medicine({ id, name: 'Alpha duplicate', times: ['08:00'] }),
    ], '2026-01-01', '2026-01-01')

    expect(due).toHaveLength(1)
    expect(due[0]).toMatchObject({
      key: `medicine-log:${id}:2026-01-01:08:00`,
      medicineName: 'Alpha duplicate',
    })
  })

  it('expands the Upcoming_Window as today through today plus six Local_Days', () => {
    const bounds = upcomingWindowBounds(new Date(2026, 0, 28, 12, 0, 0, 0))
    const due = expandSchedule([
      medicine({ id: '123e4567-e89b-12d3-a456-426614174007', name: 'Daily' }),
    ], bounds.from, bounds.to)

    expect(bounds).toEqual({ from: '2026-01-28', to: '2026-02-03' })
    expect(due.map(({ date }) => date)).toEqual([
      '2026-01-28',
      '2026-01-29',
      '2026-01-30',
      '2026-01-31',
      '2026-02-01',
      '2026-02-02',
      '2026-02-03',
    ])
  })

  it('recalculates occurrences from a changed saved schedule', () => {
    const initial = medicine({
      id: '123e4567-e89b-12d3-a456-426614174008',
      name: 'Changing routine',
      weekdays: [1],
      times: ['08:00'],
    })
    const changed: Medicine = { ...initial, weekdays: [2], times: ['09:00'] }

    expect(expandSchedule([initial], '2024-03-11', '2024-03-12').map(({ key }) => key))
      .toEqual([`medicine-log:${initial.id}:2024-03-11:08:00`])
    expect(expandSchedule([changed], '2024-03-11', '2024-03-12').map(({ key }) => key))
      .toEqual([`medicine-log:${initial.id}:2024-03-12:09:00`])
  })
})
