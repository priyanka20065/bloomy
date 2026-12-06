import { describe, expect, it } from 'vitest'
import {
  projectRelatedHealthRecord,
  projectRelatedHealthRecords,
  type RelatedHealthNoteData,
} from '../lib/medicalHistory'
import type { AppointmentFull } from '../lib/appointments'
import type { RecordView } from '../lib/records'
import type { LabData } from '../lib/wellness'

const record = <T>(
  type: string,
  data: T,
  overrides: Partial<RecordView<T>> = {},
): RecordView<T> => ({
  id: `${type}-id`,
  type,
  clientId: null,
  date: '2026-03-10',
  data,
  createdAt: '2026-03-10T10:00:00.000Z',
  updatedAt: '2026-03-10T10:00:00.000Z',
  ...overrides,
})

describe('Medical History related-record route projection', () => {
  it('maps labs, appointments, and scoped or unscoped health notes to their owning routes', () => {
    const lab = record<LabData>('lab_result', { test: 'alt', value: 42, unit: 'U/L' }, {
      id: 'lab-1',
      date: '2026-03-05',
    })
    const appointment = record<AppointmentFull>('appointment', {
      doctor: 'Dr Rao',
      time: '09:30',
    }, {
      id: 'appointment-1',
      date: '2026-03-06',
    })
    const pcosNote = record<RelatedHealthNoteData>('health_note', {
      hub: 'pcos',
      title: 'Questions about sleep',
      body: 'Bring these questions to the next visit.',
    }, { id: 'note-pcos', date: '2026-03-04' })
    const liverNote = record<RelatedHealthNoteData>('health_note', {
      hub: 'liver',
      title: 'Lab questions',
      body: 'Questions saved for later.',
    }, { id: 'note-liver', date: '2026-03-03' })
    const unscopedNote = record<RelatedHealthNoteData>('health_note', {
      title: 'General health note',
      body: 'A note without a hub.',
    }, { id: 'note-general', date: '2026-03-02' })
    const unknownHubNote = record<RelatedHealthNoteData>('health_note', {
      hub: 'legacy-hub',
      title: 'Legacy health note',
      body: 'A note from an unknown legacy hub.',
    }, { id: 'note-unknown', date: '2026-03-01' })

    expect(projectRelatedHealthRecord(lab)).toEqual({
      recordId: 'lab-1',
      recordType: 'lab_result',
      section: 'labs',
      label: 'ALT lab result',
      date: '2026-03-05',
      to: '/health/fatty-liver-hub',
    })
    expect(projectRelatedHealthRecord(appointment)).toEqual({
      recordId: 'appointment-1',
      recordType: 'appointment',
      section: 'appointments',
      label: 'Appointment with Dr Rao',
      date: '2026-03-06',
      to: '/life/appointments',
    })
    expect(projectRelatedHealthRecord(pcosNote)?.to).toBe('/health/pcos-hub')
    expect(projectRelatedHealthRecord(liverNote)?.to).toBe('/health/fatty-liver-hub')
    expect(projectRelatedHealthRecord(unscopedNote)?.to).toBe('/health')
    expect(projectRelatedHealthRecord(unknownHubNote)?.to).toBe('/health')
    expect(projectRelatedHealthRecord(pcosNote)?.label).toBe('Questions about sleep')
  })

  it('orders newest-first with deterministic ties and emits each source record once', () => {
    const rows = [
      record<RelatedHealthNoteData>('health_note', {
        hub: 'pcos',
        title: 'Beta note',
        body: 'Body',
      }, { id: 'note-beta', date: '2026-02-01' }),
      record<AppointmentFull>('appointment', { doctor: 'Dr Zed' }, {
        id: 'appointment-zed',
        date: '2026-03-01',
      }),
      record<LabData>('lab_result', { test: 'ast', value: 30, unit: 'U/L' }, {
        id: 'lab-ast',
        date: '2026-03-01',
      }),
      record<RelatedHealthNoteData>('health_note', {
        hub: 'liver',
        title: 'Alpha note',
        body: 'Body',
      }, { id: 'note-alpha', date: '2026-02-01' }),
      record<LabData>('lab_result', { test: 'alt', value: 45, unit: 'U/L' }, {
        id: 'lab-duplicate',
        date: '2026-01-01',
      }),
      record<LabData>('lab_result', { test: 'alt', value: 40, unit: 'U/L' }, {
        id: 'lab-duplicate',
        date: '2026-02-15',
      }),
    ]

    const projected = projectRelatedHealthRecords(rows)
    const reversed = projectRelatedHealthRecords([...rows].reverse())

    expect(projected.map((link) => [link.recordId, link.date])).toEqual([
      ['lab-ast', '2026-03-01'],
      ['appointment-zed', '2026-03-01'],
      ['lab-duplicate', '2026-02-15'],
      ['note-alpha', '2026-02-01'],
      ['note-beta', '2026-02-01'],
    ])
    expect(reversed).toEqual(projected)
    expect(projected.filter((link) => link.recordId === 'lab-duplicate')).toHaveLength(1)
  })

  it('excludes unsupported or malformed rows without throwing and safely falls back for unknown note hubs', () => {
    const fallback = record<RelatedHealthNoteData>('health_note', {
      hub: 'not-a-current-hub',
      title: 'Still readable',
      body: 'This legacy note still has its required content.',
    }, { id: 'fallback-note' })
    const malformed: unknown[] = [
      null,
      [],
      record('medical_history', { kind: 'condition', title: 'Do not copy this' }),
      record('lab_result', { test: 'unknown', value: 1, unit: 'U/L' }),
      record('lab_result', { test: 'alt', value: Number.NaN, unit: 'U/L' }),
      record('lab_result', { test: 'alt', value: 1, unit: '' }),
      record('appointment', { doctor: '   ' }),
      record('appointment', { doctor: 'Dr Rao', time: '9:30' }),
      record('health_note', { hub: 'pcos', title: '', body: 'Body' }),
      record('health_note', { hub: 'liver', title: 'Title', body: '' }),
      record('appointment', { doctor: 'Dr Rao' }, { id: '', date: '2026-03-10' }),
      record('appointment', { doctor: 'Dr Rao' }, { date: '2026-02-30' }),
      { id: 'missing-data', type: 'appointment', date: '2026-03-10' },
      fallback,
    ]

    expect(() => projectRelatedHealthRecords(malformed)).not.toThrow()
    expect(projectRelatedHealthRecords(malformed)).toEqual([
      {
        recordId: 'fallback-note',
        recordType: 'health_note',
        section: 'notes',
        label: 'Still readable',
        date: '2026-03-10',
        to: '/health',
      },
    ])
  })

  it('leaves source RecordViews untouched and returns links rather than Medical History copies', () => {
    const lab = Object.freeze(record<LabData>('lab_result', Object.freeze({
      test: 'alt',
      value: 42,
      unit: 'U/L',
      notes: 'Source-owned note',
    }), { id: 'immutable-lab' }))
    const appointment = Object.freeze(record<AppointmentFull>('appointment', Object.freeze({
      doctor: 'Dr Rao',
      reason: 'Source-owned reason',
    }), { id: 'immutable-appointment' }))
    const rows = Object.freeze([lab, appointment, lab])
    const before = JSON.stringify(rows)

    const links = projectRelatedHealthRecords(rows)

    expect(JSON.stringify(rows)).toBe(before)
    expect(rows[0]).toBe(lab)
    expect(rows[1]).toBe(appointment)
    expect(links).toHaveLength(2)
    for (const link of links) {
      expect(link.recordType).not.toBe('medical_history')
      expect(link).not.toHaveProperty('data')
      expect(link).not.toHaveProperty('create')
      expect(link).not.toHaveProperty('update')
      expect(link).not.toHaveProperty('copy')
      expect(link.to).not.toContain(link.recordId)
      expect(link.to).not.toContain('?')
      expect(link.to).not.toContain('#')
    }
  })
})
