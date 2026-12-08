import { act, renderHook, waitFor } from '@testing-library/react'
import type { PropsWithChildren } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '../lib/auth'
import {
  MEDICAL_HISTORY_LOAD_ERROR,
  RELATED_HISTORY_LOAD_ERRORS,
  useMedicalHistory,
} from '../lib/hooks/useMedicalHistory'
import type {
  HistoryQuery,
  MedicalHistoryData,
  RelatedHealthSection,
} from '../lib/medicalHistory'
import type { RecordView } from '../lib/records'

const fetchMock = vi.fn()
const TYPES = ['medical_history', 'lab_result', 'appointment', 'health_note'] as const
type RecordType = (typeof TYPES)[number]

const query = (overrides: Partial<HistoryQuery> = {}): HistoryQuery => ({
  text: '',
  kind: null,
  status: null,
  archived: null,
  tag: null,
  ...overrides,
})

const historyRow = (
  id: string,
  data: Partial<MedicalHistoryData> = {},
  envelope: Partial<RecordView<MedicalHistoryData>> = {},
): RecordView<MedicalHistoryData> => ({
  id,
  type: 'medical_history',
  clientId: null,
  date: null,
  data: {
    kind: 'other',
    title: `History ${id}`,
    archived: false,
    source: 'user_entered',
    ...data,
  },
  createdAt: '2020-01-01T00:00:00.000Z',
  updatedAt: '2020-01-01T00:00:00.000Z',
  ...envelope,
})

const relatedRows: Record<Exclude<RecordType, 'medical_history'>, RecordView<Record<string, unknown>>[]> = {
  lab_result: [{
    id: 'lab-1',
    type: 'lab_result',
    clientId: null,
    date: '2020-03-01',
    data: { test: 'alt', value: 42, unit: 'U/L' },
    createdAt: '2020-03-01T00:00:00.000Z',
    updatedAt: '2020-03-01T00:00:00.000Z',
  }],
  appointment: [{
    id: 'appointment-1',
    type: 'appointment',
    clientId: null,
    date: '2020-03-02',
    data: { doctor: 'Dr Rao', time: '09:30' },
    createdAt: '2020-03-02T00:00:00.000Z',
    updatedAt: '2020-03-02T00:00:00.000Z',
  }],
  health_note: [{
    id: 'note-1',
    type: 'health_note',
    clientId: null,
    date: '2020-03-03',
    data: { hub: 'pcos', title: 'Questions for next time', body: 'Saved for later.' },
    createdAt: '2020-03-03T00:00:00.000Z',
    updatedAt: '2020-03-03T00:00:00.000Z',
  }],
}

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const requestUrl = (input: RequestInfo | URL): string => {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

const requestType = (input: RequestInfo | URL): RecordType => {
  const match = /\/api\/records\/(medical_history|lab_result|appointment|health_note)/.exec(
    requestUrl(input),
  )
  if (!match) throw new Error(`Unexpected request: ${requestUrl(input)}`)
  return match[1] as RecordType
}

const waitUntilSettled = (result: { current: ReturnType<typeof useMedicalHistory> }) =>
  waitFor(() => {
    expect(result.current.loading).toBe(false)
    expect(result.current.relatedLoading).toBe(false)
  })

function deferredResponse() {
  let resolve!: (response: Response) => void
  const promise = new Promise<Response>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

beforeEach(() => {
  localStorage.setItem('bloomly.token', 'medical-history-test-token')
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('useMedicalHistory independent loading', () => {
  it('starts all four GETs in parallel and settles each resource independently without care headers', async () => {
    const pending = {
      medical_history: deferredResponse(),
      lab_result: deferredResponse(),
      appointment: deferredResponse(),
      health_note: deferredResponse(),
    }
    fetchMock.mockImplementation((input: RequestInfo | URL) => pending[requestType(input)].promise)

    const view = renderHook(() => useMedicalHistory())

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4))
    expect(new Set(fetchMock.mock.calls.map(([input]) => requestType(input)))).toEqual(new Set(TYPES))
    expect(view.result.current.loading).toBe(true)
    expect(view.result.current.relatedLoadingBySection).toEqual({
      labs: true,
      appointments: true,
      notes: true,
    })

    for (const [, init] of fetchMock.mock.calls) {
      expect(init).toMatchObject({ method: 'GET', body: undefined })
      const headerNames = Object.keys((init as RequestInit).headers as Record<string, string>)
        .map((name) => name.toLowerCase())
      expect(headerNames).not.toContain('x-bloomly-utc-offset-minutes')
    }

    pending.medical_history.resolve(jsonResponse([
      historyRow('history-1', { kind: 'condition', title: 'Asthma', status: 'ongoing' }),
    ]))
    await waitFor(() => expect(view.result.current.loading).toBe(false))
    expect(view.result.current.items.map((item) => item.id)).toEqual(['history-1'])
    expect(view.result.current.relatedLoading).toBe(true)

    pending.appointment.resolve(jsonResponse(relatedRows.appointment))
    await waitFor(() =>
      expect(view.result.current.relatedLoadingBySection.appointments).toBe(false),
    )
    expect(view.result.current.related.appointments).toHaveLength(1)
    expect(view.result.current.relatedLoadingBySection).toEqual({
      labs: true,
      appointments: false,
      notes: true,
    })

    pending.lab_result.resolve(jsonResponse(relatedRows.lab_result))
    pending.health_note.resolve(jsonResponse(relatedRows.health_note))
    await waitUntilSettled(view.result)
    expect(view.result.current.related.labs).toHaveLength(1)
    expect(view.result.current.related.notes).toHaveLength(1)
  })

  it('keeps related records available when the primary request fails and retries only History', async () => {
    let failPrimary = true
    const calls: RecordType[] = []
    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      const type = requestType(input)
      calls.push(type)
      if (type === 'medical_history' && failPrimary) {
        return Promise.resolve(jsonResponse({ error: 'internal detail' }, 500))
      }
      if (type === 'medical_history') {
        return Promise.resolve(jsonResponse([historyRow('recovered')]))
      }
      return Promise.resolve(jsonResponse(relatedRows[type]))
    })

    const view = renderHook(() => useMedicalHistory())
    await waitUntilSettled(view.result)

    expect(view.result.current.error).toBe(MEDICAL_HISTORY_LOAD_ERROR)
    expect(view.result.current.items).toEqual([])
    expect(view.result.current.related.labs).toHaveLength(1)
    expect(view.result.current.related.appointments).toHaveLength(1)
    expect(view.result.current.related.notes).toHaveLength(1)
    expect(view.result.current.relatedErrors).toEqual({
      labs: null,
      appointments: null,
      notes: null,
    })

    failPrimary = false
    await act(async () => {
      await view.result.current.reload()
    })

    expect(view.result.current.error).toBeNull()
    expect(view.result.current.items.map((item) => item.id)).toEqual(['recovered'])
    expect(calls.filter((type) => type === 'medical_history')).toHaveLength(2)
    expect(calls.filter((type) => type === 'lab_result')).toHaveLength(1)
    expect(calls.filter((type) => type === 'appointment')).toHaveLength(1)
    expect(calls.filter((type) => type === 'health_note')).toHaveLength(1)
  })

  it('replaces a prior successful related load with a local error and clears it when retry starts', async () => {
    const pendingRetry = deferredResponse()
    const calls: RecordType[] = []
    let labCalls = 0
    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      const type = requestType(input)
      calls.push(type)
      if (type === 'medical_history') {
        return Promise.resolve(jsonResponse([historyRow('history-remains-usable')]))
      }
      if (type !== 'lab_result') return Promise.resolve(jsonResponse(relatedRows[type]))

      labCalls += 1
      if (labCalls === 1) return Promise.resolve(jsonResponse(relatedRows.lab_result))
      if (labCalls === 2) {
        return Promise.resolve(jsonResponse({ error: 'stale server success detail' }, 503))
      }
      return pendingRetry.promise
    })

    const view = renderHook(() => useMedicalHistory())
    await waitUntilSettled(view.result)
    expect(view.result.current.related.labs.map((link) => link.recordId)).toEqual(['lab-1'])
    expect(view.result.current.relatedErrors.labs).toBeNull()

    await act(async () => {
      await view.result.current.reloadRelated('labs')
    })

    // Keep the last confirmed rows usable, but expose the current failure instead of stale success.
    expect(view.result.current.related.labs.map((link) => link.recordId)).toEqual(['lab-1'])
    expect(view.result.current.relatedErrors.labs).toBe(RELATED_HISTORY_LOAD_ERRORS.labs)
    expect(view.result.current.relatedErrors.labs).not.toContain('stale server')
    expect(view.result.current.items.map((item) => item.id)).toEqual(['history-remains-usable'])
    expect(view.result.current.related.appointments).toHaveLength(1)
    expect(view.result.current.related.notes).toHaveLength(1)

    let retry!: Promise<void>
    act(() => {
      retry = view.result.current.reloadRelated('labs')
    })
    await waitFor(() => {
      expect(view.result.current.relatedLoadingBySection.labs).toBe(true)
      expect(view.result.current.relatedErrors.labs).toBeNull()
    })
    expect(view.result.current.related.labs.map((link) => link.recordId)).toEqual(['lab-1'])
    expect(view.result.current.relatedLoadingBySection.appointments).toBe(false)
    expect(view.result.current.relatedLoadingBySection.notes).toBe(false)

    pendingRetry.resolve(jsonResponse([{
      ...relatedRows.lab_result[0],
      id: 'lab-refreshed',
      date: '2020-04-01',
    }]))
    await act(async () => {
      await retry
    })

    expect(view.result.current.relatedErrors.labs).toBeNull()
    expect(view.result.current.related.labs.map((link) => link.recordId)).toEqual(['lab-refreshed'])
    expect(calls.filter((type) => type === 'lab_result')).toHaveLength(3)
    expect(calls.filter((type) => type === 'medical_history')).toHaveLength(1)
    expect(calls.filter((type) => type === 'appointment')).toHaveLength(1)
    expect(calls.filter((type) => type === 'health_note')).toHaveLength(1)
  })

  it.each([
    ['labs', 'lab_result'],
    ['appointments', 'appointment'],
    ['notes', 'health_note'],
  ] as const)(
    'isolates a %s failure and retries only its source request',
    async (section: RelatedHealthSection, failedType: Exclude<RecordType, 'medical_history'>) => {
      let shouldFail = true
      const calls: RecordType[] = []
      fetchMock.mockImplementation((input: RequestInfo | URL) => {
        const type = requestType(input)
        calls.push(type)
        if (type === failedType && shouldFail) {
          return Promise.resolve(jsonResponse({ error: 'server detail must stay quiet' }, 503))
        }
        if (type === 'medical_history') {
          return Promise.resolve(jsonResponse([historyRow('history-stays-visible')]))
        }
        return Promise.resolve(jsonResponse(relatedRows[type]))
      })

      const view = renderHook(() => useMedicalHistory())
      await waitUntilSettled(view.result)

      expect(view.result.current.error).toBeNull()
      expect(view.result.current.items.map((item) => item.id)).toEqual(['history-stays-visible'])
      expect(view.result.current.relatedErrors[section]).toBe(RELATED_HISTORY_LOAD_ERRORS[section])
      expect(view.result.current.relatedErrors[section]).not.toContain('server detail')
      expect(view.result.current.related[section]).toEqual([])
      for (const other of ['labs', 'appointments', 'notes'] as const) {
        if (other !== section) {
          expect(view.result.current.relatedErrors[other]).toBeNull()
          expect(view.result.current.related[other]).toHaveLength(1)
        }
      }

      shouldFail = false
      await act(async () => {
        await view.result.current.reloadRelated(section)
      })

      expect(view.result.current.relatedErrors[section]).toBeNull()
      expect(view.result.current.related[section]).toHaveLength(1)
      expect(calls.filter((type) => type === failedType)).toHaveLength(2)
      for (const otherType of TYPES.filter((type) => type !== failedType)) {
        expect(calls.filter((type) => type === otherType)).toHaveLength(1)
      }
    },
  )

  it('drops malformed rows, reconciles duplicate ids, and exposes validated read-only links', async () => {
    const olderDuplicate = historyRow(
      'duplicate',
      { title: 'Older title' },
      { updatedAt: '2020-01-01T00:00:00.000Z' },
    )
    const newerDuplicate = historyRow(
      'duplicate',
      { title: 'Newer title' },
      { updatedAt: '2021-01-01T00:00:00.000Z' },
    )
    const missingRequired = historyRow('missing-required') as unknown as Record<string, unknown>
    missingRequired.data = { kind: 'condition', title: 'Missing source', archived: false }

    const rows: Record<RecordType, unknown[]> = {
      medical_history: [
        null,
        historyRow('valid', {
          kind: 'allergy',
          title: '  Pollen  ',
          severity: 'unknown',
          tags: [' Seasonal '],
        }),
        { ...historyRow('wrong-type'), type: 'appointment' },
        { ...historyRow('bad-date'), date: '2020-02-30' },
        { ...historyRow('bad-created'), createdAt: 'not-an-instant' },
        missingRequired,
        olderDuplicate,
        newerDuplicate,
      ],
      lab_result: [
        ...relatedRows.lab_result,
        null,
        { ...relatedRows.lab_result[0], id: 'unknown-test', data: { test: 'unknown', value: 1, unit: 'U/L' } },
        { ...relatedRows.lab_result[0], id: 'bad-number', data: { test: 'alt', value: Number.NaN, unit: 'U/L' } },
        { ...relatedRows.appointment[0], id: 'wrong-related-type' },
      ],
      appointment: [
        ...relatedRows.appointment,
        { ...relatedRows.appointment[0], id: 'blank-doctor', data: { doctor: '   ' } },
        { ...relatedRows.appointment[0], id: 'bad-time', data: { doctor: 'Dr Rao', time: '9:30' } },
      ],
      health_note: [
        ...relatedRows.health_note,
        { ...relatedRows.health_note[0], id: 'blank-body', data: { title: 'Title', body: ' ' } },
        { ...relatedRows.health_note[0], id: '', data: { title: 'No id', body: 'Body' } },
      ],
    }

    fetchMock.mockImplementation((input: RequestInfo | URL) =>
      Promise.resolve(jsonResponse(rows[requestType(input)])),
    )

    // Hub routes are exposed only for conditions the signed-in user chose.
    localStorage.setItem('bloomly.token', 'history-loading-token')
    localStorage.setItem('bloomly.user', JSON.stringify({
      id: 'user-1',
      email: 'history@example.com',
      name: 'History User',
      profile: { onboardingCompleted: true, conditions: ['PCOS', 'Fatty liver'] },
    }))
    const wrapper = ({ children }: PropsWithChildren) => <AuthProvider>{children}</AuthProvider>
    const view = renderHook(() => useMedicalHistory(), { wrapper })
    await waitUntilSettled(view.result)

    expect(view.result.current.error).toBeNull()
    expect(view.result.current.items.map((item) => [item.id, item.title])).toEqual([
      ['valid', 'Pollen'],
      ['duplicate', 'Newer title'],
    ])
    expect(view.result.current.items[0].tags).toEqual(['Seasonal'])
    expect(view.result.current.related.labs.map((link) => link.recordId)).toEqual(['lab-1'])
    expect(view.result.current.related.appointments.map((link) => link.recordId)).toEqual([
      'appointment-1',
    ])
    expect(view.result.current.related.notes.map((link) => link.recordId)).toEqual(['note-1'])
    expect(view.result.current.related.labs[0].to).toBe('/health/fatty-liver-hub')
    expect(view.result.current.related.appointments[0].to).toBe('/life/appointments')
    expect(view.result.current.related.notes[0].to).toBe('/health/pcos-hub')
    for (const link of Object.values(view.result.current.related).flat()) {
      expect(Object.keys(link).sort()).toEqual([
        'date',
        'label',
        'recordId',
        'recordType',
        'section',
        'to',
      ])
      expect(link).not.toHaveProperty('data')
      expect(link).not.toHaveProperty('copy')
      expect(link).not.toHaveProperty('create')
      expect(link).not.toHaveProperty('update')
      expect(link).not.toHaveProperty('remove')
      expect(link.to).not.toContain(link.recordId)
    }
    expect(fetchMock.mock.calls.every(([, init]) => (init as RequestInit).method === 'GET')).toBe(true)
  })

  it('recomputes filtered, timeline, category, and summary projections after query and reload changes', async () => {
    let currentHistory = [
      historyRow('condition', {
        kind: 'condition',
        title: 'Asthma history',
        status: 'ongoing',
        tags: ['respiratory'],
      }, { date: '2020-03-01' }),
      historyRow('allergy', {
        kind: 'allergy',
        title: 'Pollen allergy',
        status: 'unknown',
        severity: 'unknown',
      }, { createdAt: '2021-01-01T00:00:00.000Z', updatedAt: '2021-01-01T00:00:00.000Z' }),
      historyRow('archived', {
        kind: 'procedure',
        title: 'Old procedure',
        archived: true,
      }, { date: '2019-01-01' }),
    ]

    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      const type = requestType(input)
      return Promise.resolve(jsonResponse(
        type === 'medical_history' ? currentHistory : relatedRows[type],
      ))
    })

    const view = renderHook(
      ({ selectedQuery }) => useMedicalHistory(selectedQuery),
      { initialProps: { selectedQuery: query() } },
    )
    await waitUntilSettled(view.result)

    expect(view.result.current.filtered.map((item) => item.id)).toEqual([
      'condition',
      'allergy',
      'archived',
    ])
    expect(view.result.current.timeline.map((item) => item.id)).toEqual([
      'condition',
      'archived',
      'allergy',
    ])
    expect([...view.result.current.categories.keys()]).toEqual(['condition', 'allergy'])
    expect(view.result.current.summaries.activeConditions.map((item) => item.id)).toEqual([
      'condition',
    ])
    expect(view.result.current.summaries.allergies.map((item) => item.id)).toEqual(['allergy'])

    view.rerender({ selectedQuery: query({ text: 'POLLEN', archived: false }) })
    expect(view.result.current.filtered.map((item) => item.id)).toEqual(['allergy'])
    expect(view.result.current.timeline.map((item) => item.id)).toEqual(['allergy'])
    expect([...view.result.current.categories.keys()]).toEqual(['allergy'])
    // Page summaries intentionally describe all authoritative items rather than the active filter.
    expect(view.result.current.summaries.activeConditions.map((item) => item.id)).toEqual([
      'condition',
    ])

    currentHistory = [historyRow('replacement', {
      kind: 'condition',
      title: 'Replacement condition',
      status: 'active',
    })]
    await act(async () => {
      await view.result.current.reload()
    })

    expect(view.result.current.items.map((item) => item.id)).toEqual(['replacement'])
    expect(view.result.current.filtered).toEqual([])
    expect(view.result.current.timeline).toEqual([])
    expect([...view.result.current.categories]).toEqual([])
    expect(view.result.current.summaries.activeConditions.map((item) => item.id)).toEqual([
      'replacement',
    ])
  })
})
