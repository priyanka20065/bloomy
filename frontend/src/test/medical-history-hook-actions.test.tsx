import { act, renderHook, waitFor } from '@testing-library/react'
import type { PropsWithChildren } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import {
  MEDICAL_HISTORY_ACTION_ERRORS,
  MEDICAL_HISTORY_CREATED_REACTION_LINE,
  useMedicalHistory,
} from '../lib/hooks/useMedicalHistory'
import {
  planHistoryImport,
  type HistoryImportProfile,
  type MedicalHistoryData,
  type MedicalHistoryRecord,
} from '../lib/medicalHistory'
import type { RecordView } from '../lib/records'

type StoredRecord = RecordView<Record<string, unknown>>
type CreateOverride = 'fail' | StoredRecord
type RelatedRecordType = 'lab_result' | 'appointment' | 'health_note'
type RelatedSeed = Partial<Record<RelatedRecordType, StoredRecord[]>>

interface ApiCall {
  method: string
  url: string
  body: Record<string, unknown> | null
  headers: Record<string, string>
}

interface FakeControls {
  failNextPost: number
  failNextPut: number
  failNextDelete: number
  createOverrides: Map<string, CreateOverride[]>
}

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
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
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: '2025-01-01T00:00:00.000Z',
  ...envelope,
})

const relatedRow = (
  id: string,
  type: RelatedRecordType,
  date: string,
  data: Record<string, unknown>,
): StoredRecord => ({
  id,
  type,
  clientId: null,
  date,
  data,
  createdAt: `${date}T00:00:00.000Z`,
  updatedAt: `${date}T00:00:00.000Z`,
})

const PRIVATE_HISTORY_DETAILS = Object.freeze({
  title: 'Private title sentinel 6f92',
  clinician: 'Private clinician sentinel 6f92',
  place: 'Private place sentinel 6f92',
  tag: 'private-tag-sentinel-6f92',
  note: 'Private note sentinel 6f92',
})

const expectToOmit = (actual: unknown, privateValues: readonly string[]) => {
  const rendered = String(JSON.stringify(actual) ?? actual ?? '').toLowerCase()
  for (const value of privateValues) {
    expect(rendered).not.toContain(value.toLowerCase())
  }
}

const expectToOmitPrivateHistoryDetails = (actual: unknown) =>
  expectToOmit(actual, Object.values(PRIVATE_HISTORY_DETAILS))

const callHeaders = (init?: RequestInit): Record<string, string> =>
  Object.fromEntries(new Headers(init?.headers).entries())

const requestUrl = (input: RequestInfo | URL): string => {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

function fakeApi(
  seed: RecordView<MedicalHistoryData>[] = [],
  relatedSeed: RelatedSeed = {},
) {
  const calls: ApiCall[] = []
  const store: StoredRecord[] = seed.map(
    (record) => structuredClone(record) as unknown as StoredRecord,
  )
  const controls: FakeControls = {
    failNextPost: 0,
    failNextPut: 0,
    failNextDelete: 0,
    createOverrides: new Map(),
  }
  let sequence = 0

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = requestUrl(input)
    const method = init?.method ?? 'GET'
    const body = init?.body === undefined
      ? null
      : JSON.parse(String(init.body)) as Record<string, unknown>
    calls.push({ method, url, body, headers: callHeaders(init) })

    const match = /\/api\/records\/([a-z_]+)(?:\/([^?]+))?/.exec(url)
    if (!match) return jsonResponse({ error: 'Unexpected request' }, 404)
    const [, type, id] = match

    if (method === 'GET') {
      if (type === 'medical_history') {
        return jsonResponse(store.filter((record) => record.type === type))
      }
      const related = type === 'lab_result'
        ? relatedSeed.lab_result
        : type === 'appointment'
          ? relatedSeed.appointment
          : type === 'health_note'
            ? relatedSeed.health_note
            : undefined
      return jsonResponse(related ?? [])
    }

    if (method === 'POST') {
      if (controls.failNextPost > 0) {
        controls.failNextPost -= 1
        return jsonResponse({ error: 'server detail must remain private' }, 503)
      }

      const clientId = String(body?.clientId ?? '')
      const overrides = controls.createOverrides.get(clientId)
      const override = overrides?.shift()
      if (overrides?.length === 0) controls.createOverrides.delete(clientId)
      if (override === 'fail') {
        return jsonResponse({ error: 'server detail must remain private' }, 503)
      }
      if (override !== undefined) return jsonResponse(override)

      const existing = store.find((record) => record.clientId === clientId)
      if (existing) return jsonResponse(existing)

      sequence += 1
      const timestamp = `2025-02-${String(sequence).padStart(2, '0')}T00:00:00.000Z`
      const created: StoredRecord = {
        id: `created-${sequence}`,
        type,
        clientId,
        date: typeof body?.date === 'string' ? body.date : null,
        data: structuredClone(body?.data ?? {}) as Record<string, unknown>,
        createdAt: timestamp,
        updatedAt: timestamp,
      }
      store.push(created)
      return jsonResponse(created)
    }

    if (method === 'PUT') {
      if (controls.failNextPut > 0) {
        controls.failNextPut -= 1
        return jsonResponse({ error: 'server detail must remain private' }, 500)
      }
      const index = store.findIndex((record) => record.id === id)
      if (index < 0) return jsonResponse({ error: 'missing' }, 404)
      const saved: StoredRecord = {
        ...store[index],
        date: typeof body?.date === 'string' ? body.date : null,
        data: structuredClone(body?.data ?? {}) as Record<string, unknown>,
        updatedAt: '2025-03-01T00:00:00.000Z',
      }
      store[index] = saved
      return jsonResponse(saved)
    }

    if (method === 'DELETE') {
      if (controls.failNextDelete > 0) {
        controls.failNextDelete -= 1
        return jsonResponse({ error: 'server detail must remain private' }, 500)
      }
      const index = store.findIndex((record) => record.id === id)
      if (index < 0) return jsonResponse({ error: 'missing' }, 404)
      store.splice(index, 1)
      return new Response(null, { status: 204 })
    }

    return jsonResponse({ error: 'Unexpected method' }, 405)
  })

  vi.stubGlobal('fetch', fetchMock)
  return { calls, controls, fetchMock, store }
}

const writeCalls = (calls: readonly ApiCall[], method?: string): ApiCall[] =>
  calls.filter((call) =>
    call.url.includes('/api/records/medical_history') &&
    call.method !== 'GET' &&
    (method === undefined || call.method === method),
  )

const careHeader = (call: ApiCall): string | undefined =>
  call.headers['x-bloomly-utc-offset-minutes']

function mountHook(profile: Record<string, unknown> = {}) {
  localStorage.setItem('bloomly.token', 'history-action-token')
  localStorage.setItem('bloomly.user', JSON.stringify({
    id: 'user-1',
    email: 'history@example.com',
    name: 'History User',
    profile: { onboardingCompleted: true, ...profile },
  }))
  const bus = createReactionBus()
  const react = vi.spyOn(bus, 'react')
  const wrapper = ({ children }: PropsWithChildren) => (
    <AuthProvider>
      <BunnyBusProvider bus={bus}>{children}</BunnyBusProvider>
    </AuthProvider>
  )
  const view = renderHook(() => useMedicalHistory(), { wrapper })
  return { ...view, bus, react }
}

const waitUntilLoaded = (result: { current: ReturnType<typeof useMedicalHistory> }) =>
  waitFor(() => {
    expect(result.current.loading).toBe(false)
    expect(result.current.relatedLoading).toBe(false)
  })

const asHistoryRecord = (record: StoredRecord): MedicalHistoryRecord => ({
  ...(record.data as unknown as MedicalHistoryData),
  id: record.id,
  date: record.date as MedicalHistoryRecord['date'],
  clientId: record.clientId,
  createdAt: record.createdAt,
  updatedAt: record.updatedAt,
})

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('useMedicalHistory actions', () => {
  it('rejects invalid drafts locally, then reconciles a successful create and reacts exactly once', async () => {
    const api = fakeApi()
    const view = mountHook()
    await waitUntilLoaded(view.result)

    let invalid: MedicalHistoryRecord | null = null
    await act(async () => {
      invalid = await view.result.current.create({ kind: 'condition', title: '   ' })
    })

    expect(invalid).toBeNull()
    expect(writeCalls(api.calls)).toEqual([])
    expect(view.result.current.actionError).toContain('title')
    expectToOmitPrivateHistoryDetails(view.result.current.actionError)
    expect(view.result.current.failedDraft).toMatchObject({ title: '   ' })
    expect(view.result.current.retryState).toBeNull()
    expect(view.react).not.toHaveBeenCalled()

    let saved: MedicalHistoryRecord | null = null
    await act(async () => {
      saved = await view.result.current.create({
        kind: 'condition',
        title: `  ${PRIVATE_HISTORY_DETAILS.title}  `,
        status: 'ongoing',
        clinician: ` ${PRIVATE_HISTORY_DETAILS.clinician} `,
        place: ` ${PRIVATE_HISTORY_DETAILS.place} `,
        tags: [` ${PRIVATE_HISTORY_DETAILS.tag} `],
        notes: PRIVATE_HISTORY_DETAILS.note,
      })
    })

    expect(saved).toMatchObject({
      title: PRIVATE_HISTORY_DETAILS.title,
      status: 'ongoing',
      clinician: PRIVATE_HISTORY_DETAILS.clinician,
      place: PRIVATE_HISTORY_DETAILS.place,
      tags: [PRIVATE_HISTORY_DETAILS.tag],
      notes: PRIVATE_HISTORY_DETAILS.note,
      source: 'user_entered',
      archived: false,
    })
    expect(view.result.current.items).toEqual([saved])
    expect(api.store.map(asHistoryRecord)).toEqual([saved])
    expect(view.result.current.actionError).toBeNull()
    expect(view.result.current.failedDraft).toBeNull()

    const posts = writeCalls(api.calls, 'POST')
    expect(posts).toHaveLength(1)
    expect(posts[0].body?.data).toMatchObject({
      title: PRIVATE_HISTORY_DETAILS.title,
      clinician: PRIVATE_HISTORY_DETAILS.clinician,
      place: PRIVATE_HISTORY_DETAILS.place,
      tags: [PRIVATE_HISTORY_DETAILS.tag],
      notes: PRIVATE_HISTORY_DETAILS.note,
      source: 'user_entered',
      archived: false,
    })
    expect(writeCalls(api.calls).map((call) => call.method)).toEqual(['POST'])
    expect(careHeader(posts[0])).toBe(String(-new Date().getTimezoneOffset()))
    expect(view.react).toHaveBeenCalledTimes(1)
    expect(view.react).toHaveBeenCalledWith('motivational', {
      line: MEDICAL_HISTORY_CREATED_REACTION_LINE,
    })
    expectToOmitPrivateHistoryDetails({
      calls: view.react.mock.calls,
      actionErrors: Object.values(MEDICAL_HISTORY_ACTION_ERRORS),
    })
    expect(api.calls.filter((call) => call.method === 'GET')).toHaveLength(4)
    expect(view.result.current.relatedErrors).toEqual({
      labs: null,
      appointments: null,
      notes: null,
    })
  })

  it('keeps a failed create draft and stable client id, then reacts only after its retry succeeds', async () => {
    const api = fakeApi()
    api.controls.failNextPost = 1
    const view = mountHook()
    await waitUntilLoaded(view.result)

    const draft = {
      kind: 'procedure' as const,
      title: PRIVATE_HISTORY_DETAILS.title,
      clinician: PRIVATE_HISTORY_DETAILS.clinician,
      place: PRIVATE_HISTORY_DETAILS.place,
      tags: [PRIVATE_HISTORY_DETAILS.tag],
      notes: PRIVATE_HISTORY_DETAILS.note,
    }
    await act(async () => {
      expect(await view.result.current.create(draft)).toBeNull()
    })

    const failedPost = writeCalls(api.calls, 'POST')[0]
    expect(view.result.current.items).toEqual([])
    expect(api.store).toEqual([])
    expect(view.result.current.actionError).toBe(MEDICAL_HISTORY_ACTION_ERRORS.create)
    expectToOmitPrivateHistoryDetails(view.result.current.actionError)
    expect(view.result.current.failedDraft).toEqual(draft)
    expect(view.result.current.retryState).toMatchObject({ action: 'create' })
    expect(view.react).not.toHaveBeenCalled()

    let retried = false
    await act(async () => {
      retried = await view.result.current.retryAction()
    })

    expect(retried).toBe(true)
    expect(view.result.current.items).toHaveLength(1)
    expect(view.result.current.items[0]).toMatchObject(draft)
    expect(api.store.map(asHistoryRecord)).toEqual(view.result.current.items)
    const posts = writeCalls(api.calls, 'POST')
    expect(posts).toHaveLength(2)
    expect(posts.map((call) => call.body?.clientId)).toEqual([
      failedPost.body?.clientId,
      failedPost.body?.clientId,
    ])
    expect(writeCalls(api.calls).map((call) => call.method)).toEqual(['POST', 'POST'])
    expect(view.react).toHaveBeenCalledTimes(1)
    expectToOmitPrivateHistoryDetails(view.react.mock.calls)
  })

  it('keeps the saved record authoritative on update failure and retries the preserved draft with care headers', async () => {
    const seed = historyRow('saved', {
      kind: 'condition',
      title: 'Saved title',
      status: 'active',
      clinician: 'Saved clinician',
    })
    const api = fakeApi([seed])
    api.controls.failNextPut = 1
    const view = mountHook()
    await waitUntilLoaded(view.result)

    const original = view.result.current.items[0]
    const draft = {
      title: PRIVATE_HISTORY_DETAILS.title,
      status: 'resolved' as const,
      clinician: PRIVATE_HISTORY_DETAILS.clinician,
      place: PRIVATE_HISTORY_DETAILS.place,
      tags: [PRIVATE_HISTORY_DETAILS.tag],
      notes: PRIVATE_HISTORY_DETAILS.note,
    }
    await act(async () => {
      expect(await view.result.current.update(original, draft)).toBeNull()
    })

    expect(view.result.current.items).toEqual([original])
    expect(api.store.map(asHistoryRecord)).toEqual([original])
    expect(view.result.current.actionError).toBe(MEDICAL_HISTORY_ACTION_ERRORS.update)
    expectToOmitPrivateHistoryDetails(view.result.current.actionError)
    expect(view.result.current.failedDraft).toEqual(draft)
    expect(view.result.current.retryState).toMatchObject({ action: 'update' })
    expect(view.react).not.toHaveBeenCalled()

    await act(async () => {
      expect(await view.result.current.retryAction()).toBe(true)
    })

    expect(view.result.current.items[0]).toMatchObject(draft)
    expect(api.store.map(asHistoryRecord)).toEqual(view.result.current.items)
    const puts = writeCalls(api.calls, 'PUT')
    expect(puts).toHaveLength(2)
    expect(puts.map((call) => call.url)).toEqual([
      '/api/records/medical_history/saved',
      '/api/records/medical_history/saved',
    ])
    expect(puts.every((call) => careHeader(call) === String(-new Date().getTimezoneOffset())))
      .toBe(true)
    expect(view.react).not.toHaveBeenCalled()
  })

  it('archives, restores, and performs confirmed delete in order while retaining authoritative state on failures', async () => {
    const api = fakeApi([historyRow('lifecycle', {
      kind: 'allergy',
      title: PRIVATE_HISTORY_DETAILS.title,
      clinician: PRIVATE_HISTORY_DETAILS.clinician,
      place: PRIVATE_HISTORY_DETAILS.place,
      tags: [PRIVATE_HISTORY_DETAILS.tag],
      notes: PRIVATE_HISTORY_DETAILS.note,
      severity: 'unknown',
    })])
    const view = mountHook()
    await waitUntilLoaded(view.result)

    expect(writeCalls(api.calls, 'DELETE')).toEqual([])
    await act(async () => {
      expect(await view.result.current.archive(view.result.current.items[0])).toBe(true)
    })
    expect(view.result.current.items[0].archived).toBe(true)
    expect(api.store.map(asHistoryRecord)[0].archived).toBe(true)
    expect(writeCalls(api.calls, 'DELETE')).toEqual([])

    api.controls.failNextPut = 1
    await act(async () => {
      expect(await view.result.current.restore(view.result.current.items[0])).toBe(false)
    })
    expect(view.result.current.items[0].archived).toBe(true)
    expect(api.store.map(asHistoryRecord)[0].archived).toBe(true)
    expect(view.result.current.actionError).toBe(MEDICAL_HISTORY_ACTION_ERRORS.restore)
    expectToOmitPrivateHistoryDetails(view.result.current.actionError)
    await act(async () => {
      expect(await view.result.current.retryAction()).toBe(true)
    })
    expect(view.result.current.items[0].archived).toBe(false)
    expect(api.store.map(asHistoryRecord)).toEqual(view.result.current.items)

    // The page/dialog owns confirmation; the hook sends no DELETE until the confirmed caller invokes remove.
    expect(writeCalls(api.calls, 'DELETE')).toEqual([])
    api.controls.failNextDelete = 1
    await act(async () => {
      expect(await view.result.current.remove(view.result.current.items[0])).toBe(false)
    })
    expect(view.result.current.items).toHaveLength(1)
    expect(api.store).toHaveLength(1)
    expect(view.result.current.actionError).toBe(MEDICAL_HISTORY_ACTION_ERRORS.delete)
    expectToOmitPrivateHistoryDetails(view.result.current.actionError)
    expect(view.result.current.retryState).toMatchObject({ action: 'delete' })
    await act(async () => {
      expect(await view.result.current.retryAction()).toBe(true)
    })
    expect(view.result.current.items).toEqual([])
    expect(api.store).toEqual([])

    const writes = writeCalls(api.calls)
    expect(writes.map((call) => call.method)).toEqual([
      'PUT',
      'PUT',
      'PUT',
      'DELETE',
      'DELETE',
    ])
    expect(writes.map((call) => call.url)).toEqual(
      Array.from({ length: 5 }, () => '/api/records/medical_history/lifecycle'),
    )
    expect(writeCalls(api.calls, 'PUT').map((call) =>
      (call.body?.data as Record<string, unknown>).archived)).toEqual([true, false, false])
    expect(view.react).not.toHaveBeenCalled()
  })

  it('exposes related records as read-only navigation to each existing owning feature', async () => {
    const api = fakeApi([], {
      lab_result: [relatedRow('lab-nav', 'lab_result', '2020-01-01', {
        test: 'alt',
        value: 42,
        unit: 'U/L',
      })],
      appointment: [relatedRow('appointment-nav', 'appointment', '2020-01-02', {
        doctor: 'Dr Existing Feature',
        time: '09:30',
      })],
      health_note: [
        relatedRow('pcos-note-nav', 'health_note', '2020-01-03', {
          hub: 'pcos',
          title: 'Existing PCOS note',
          body: 'Read only body',
        }),
        relatedRow('liver-note-nav', 'health_note', '2020-01-04', {
          hub: 'liver',
          title: 'Existing liver note',
          body: 'Read only body',
        }),
        relatedRow('general-note-nav', 'health_note', '2020-01-05', {
          title: 'Existing general note',
          body: 'Read only body',
        }),
      ],
    })
    const view = mountHook({ conditions: ['PCOS', 'Fatty liver'] })
    await waitUntilLoaded(view.result)

    expect(view.result.current.related.labs.map(({ recordId, to }) => ({ recordId, to })))
      .toEqual([{ recordId: 'lab-nav', to: '/health/fatty-liver-hub' }])
    expect(view.result.current.related.appointments.map(({ recordId, to }) => ({ recordId, to })))
      .toEqual([{ recordId: 'appointment-nav', to: '/life/appointments' }])
    expect(view.result.current.related.notes.map(({ recordId, to }) => ({ recordId, to })))
      .toEqual([
        { recordId: 'general-note-nav', to: '/health' },
        { recordId: 'liver-note-nav', to: '/health/fatty-liver-hub' },
        { recordId: 'pcos-note-nav', to: '/health/pcos-hub' },
      ])

    for (const link of Object.values(view.result.current.related).flat()) {
      expect(link).not.toHaveProperty('data')
      expect(link).not.toHaveProperty('copy')
      expect(link).not.toHaveProperty('create')
      expect(link).not.toHaveProperty('update')
      expect(link).not.toHaveProperty('remove')
      expect(link.to).not.toContain(link.recordId)
      expect(link.to).not.toContain('?')
      expect(link.to).not.toContain('#')
    }
    expect(writeCalls(api.calls)).toEqual([])
    expect(api.store).toEqual([])
    expect(api.calls.map((call) => call.method)).toEqual(['GET', 'GET', 'GET', 'GET'])
    expect(view.react).not.toHaveBeenCalled()
  })

  it('falls back to /health for related links into condition hubs the user did not choose', async () => {
    fakeApi([], {
      lab_result: [relatedRow('lab-nav', 'lab_result', '2020-01-01', { test: 'alt', value: 42, unit: 'U/L' })],
      health_note: [
        relatedRow('pcos-note-nav', 'health_note', '2020-01-03', { hub: 'pcos', title: 'Existing PCOS note', body: 'Read only body' }),
        relatedRow('liver-note-nav', 'health_note', '2020-01-04', { hub: 'liver', title: 'Existing liver note', body: 'Read only body' }),
      ],
    })
    const view = mountHook({ conditions: ['PCOS'] })
    await waitUntilLoaded(view.result)
    const to = (links: readonly { recordId: string; to: string }[]) => links.map(({ recordId, to: href }) => ({ recordId, to: href }))
    // PCOS was chosen, so its hub link stays; the Fatty liver hub was not, so those links fall back to /health.
    expect(to(view.result.current.related.labs)).toEqual([{ recordId: 'lab-nav', to: '/health' }])
    expect(to(view.result.current.related.notes)).toEqual([
      { recordId: 'liver-note-nav', to: '/health' },
      { recordId: 'pcos-note-nav', to: '/health/pcos-hub' },
    ])
  })

  it('imports profile entries sequentially with exact mappings, idempotency, and no profile mutation or reaction', async () => {
    const conditions = ['  Asthma  ', 'asthma', 'x'.repeat(161)]
    const allergies = ['Pollen']
    const profile = { conditions, allergies }
    const before = structuredClone(profile)
    const plan = planHistoryImport(profile, [])
    const api = fakeApi()
    const view = mountHook(profile)
    await waitUntilLoaded(view.result)

    let firstReport = view.result.current.importReport
    await act(async () => {
      firstReport = await view.result.current.importProfile()
    })

    expect(firstReport).toEqual({
      created: 2,
      matched: 0,
      skipped: 1,
      invalid: 1,
      incomplete: 0,
    })
    expect(profile).toEqual(before)
    expect(conditions).toEqual(before.conditions)
    expect(allergies).toEqual(before.allergies)
    const persistedUser = JSON.parse(localStorage.getItem('bloomly.user') ?? '{}') as {
      profile?: HistoryImportProfile
    }
    expect(persistedUser.profile?.conditions).toEqual(before.conditions)
    expect(persistedUser.profile?.allergies).toEqual(before.allergies)
    expect(view.result.current.items.map((item) => item.title)).toEqual(['Asthma', 'Pollen'])
    expect(api.store.map(asHistoryRecord)).toEqual(view.result.current.items)
    expect(view.result.current.items.find((item) => item.kind === 'condition')).toMatchObject({
      status: 'unknown',
      source: 'profile_import',
      archived: false,
    })
    expect(view.result.current.items.find((item) => item.kind === 'allergy')).toMatchObject({
      status: 'unknown',
      source: 'profile_import',
      severity: 'unknown',
      archived: false,
    })

    const firstPosts = writeCalls(api.calls, 'POST')
    expect(firstPosts).toHaveLength(2)
    expect(firstPosts.every((call) => careHeader(call) === String(-new Date().getTimezoneOffset())))
      .toBe(true)
    expect(firstPosts.map((call) => ({
      clientId: call.body?.clientId,
      date: call.body?.date,
      data: call.body?.data,
    }))).toEqual(plan.created.map((candidate) => ({
      clientId: candidate.clientId,
      date: candidate.date,
      data: candidate.data,
    })))
    expect(api.store.map((record) => record.createdAt)).toEqual([
      '2025-02-01T00:00:00.000Z',
      '2025-02-02T00:00:00.000Z',
    ])

    let repeatedReport = view.result.current.importReport
    await act(async () => {
      repeatedReport = await view.result.current.importProfile()
    })
    expect(repeatedReport).toEqual({
      created: 0,
      matched: 2,
      skipped: 1,
      invalid: 1,
      incomplete: 0,
    })
    expect(writeCalls(api.calls, 'POST')).toHaveLength(2)
    expect(api.calls.some((call) => call.url.includes('/api/me/profile'))).toBe(false)
    expect(profile).toEqual(before)
    expect(view.react).not.toHaveBeenCalled()
  })

  it('reconciles an accepted import from the authoritative server record', async () => {
    const profile: HistoryImportProfile = {
      conditions: ['Server title'],
      allergies: [],
    }
    const candidate = planHistoryImport(profile, []).created[0]
    const authoritative = historyRow('server-import', {
      kind: 'condition',
      title: '  SERVER TITLE  ',
      status: 'resolved',
      archived: true,
      source: 'profile_import',
      tags: [' Server tag '],
    }, {
      clientId: candidate.clientId,
      createdAt: '2025-04-01T00:00:00.000Z',
      updatedAt: '2025-04-02T00:00:00.000Z',
    }) as unknown as StoredRecord
    const api = fakeApi()
    api.controls.createOverrides.set(candidate.clientId, [authoritative])
    const view = mountHook(profile as Record<string, unknown>)
    await waitUntilLoaded(view.result)

    let report = view.result.current.importReport
    await act(async () => {
      report = await view.result.current.importProfile()
    })

    expect(report).toEqual({
      created: 1,
      matched: 0,
      skipped: 0,
      invalid: 0,
      incomplete: 0,
    })
    expect(writeCalls(api.calls, 'POST')[0].body?.data).toMatchObject({
      title: 'Server title',
      status: 'unknown',
      archived: false,
    })
    expect(view.result.current.items).toEqual([
      expect.objectContaining({
        id: 'server-import',
        title: 'SERVER TITLE',
        status: 'resolved',
        archived: true,
        source: 'profile_import',
        tags: ['Server tag'],
        updatedAt: '2025-04-02T00:00:00.000Z',
      }),
    ])
    expect(writeCalls(api.calls, 'PUT')).toEqual([])
    expect(view.react).not.toHaveBeenCalled()
  })

  it('uses one deterministic collision retry, skips a second mismatch, and never overwrites collision records', async () => {
    const profile: HistoryImportProfile = {
      conditions: ['Collision recovered'],
      allergies: ['Collision skipped'],
    }
    const plan = planHistoryImport(profile, [])
    const recovered = plan.created.find((candidate) => candidate.kind === 'condition')!
    const skipped = plan.created.find((candidate) => candidate.kind === 'allergy')!
    const mismatch = (id: string, clientId: string): StoredRecord =>
      historyRow(id, {
        kind: 'condition',
        title: 'Different normalized title',
      }, { clientId }) as unknown as StoredRecord

    const api = fakeApi()
    api.controls.createOverrides.set(recovered.clientId, [
      mismatch('primary-collision', recovered.clientId),
    ])
    api.controls.createOverrides.set(skipped.clientId, [
      mismatch('allergy-primary-collision', skipped.clientId),
    ])
    api.controls.createOverrides.set(skipped.retryClientId, [
      mismatch('allergy-retry-collision', skipped.retryClientId),
    ])
    const view = mountHook(profile as Record<string, unknown>)
    await waitUntilLoaded(view.result)

    let report = view.result.current.importReport
    await act(async () => {
      report = await view.result.current.importProfile()
    })

    expect(report).toEqual({
      created: 1,
      matched: 0,
      skipped: 1,
      invalid: 0,
      incomplete: 0,
    })
    expect(writeCalls(api.calls, 'POST').map((call) => call.body?.clientId)).toEqual([
      recovered.clientId,
      recovered.retryClientId,
      skipped.clientId,
      skipped.retryClientId,
    ])
    expect(writeCalls(api.calls, 'PUT')).toEqual([])
    expect(view.result.current.items.map((item) => item.title)).toEqual(['Collision recovered'])
    expect(api.store.map(asHistoryRecord).map((item) => item.title)).toEqual(['Collision recovered'])
    expect(view.react).not.toHaveBeenCalled()
  })

  it('reports partial import progress and retries only the failed and not-yet-attempted entries', async () => {
    const profile: HistoryImportProfile = {
      conditions: ['First completed', 'Second pending', 'Third not attempted'],
      allergies: [],
    }
    const plan = planHistoryImport(profile, [])
    const [first, second, third] = plan.created
    const api = fakeApi()
    api.controls.createOverrides.set(second.clientId, ['fail'])
    const view = mountHook(profile as Record<string, unknown>)
    await waitUntilLoaded(view.result)

    let partial = view.result.current.importReport
    await act(async () => {
      partial = await view.result.current.importProfile()
    })

    expect(partial).toEqual({
      created: 1,
      matched: 0,
      skipped: 0,
      invalid: 0,
      incomplete: 2,
    })
    expect(view.result.current.items.map((item) => item.title)).toEqual(['First completed'])
    expect(api.store.map(asHistoryRecord)).toEqual(view.result.current.items)
    expect(view.result.current.actionError).toBe(MEDICAL_HISTORY_ACTION_ERRORS.import)
    expectToOmit(
      view.result.current.actionError,
      profile.conditions?.filter((value): value is string => typeof value === 'string') ?? [],
    )
    expect(view.result.current.retryState).toEqual({ action: 'import' })
    expect(writeCalls(api.calls, 'POST').map((call) => call.body?.clientId)).toEqual([
      first.clientId,
      second.clientId,
    ])

    await act(async () => {
      expect(await view.result.current.retryAction()).toBe(true)
    })

    expect(view.result.current.importReport).toEqual({
      created: 3,
      matched: 0,
      skipped: 0,
      invalid: 0,
      incomplete: 0,
    })
    expect(view.result.current.items.map((item) => item.title)).toEqual([
      'First completed',
      'Second pending',
      'Third not attempted',
    ])
    expect(api.store.map(asHistoryRecord)).toEqual(view.result.current.items)
    const posts = writeCalls(api.calls, 'POST')
    expect(posts.map((call) => call.body?.clientId)).toEqual([
      first.clientId,
      second.clientId,
      second.clientId,
      third.clientId,
    ])
    expect(posts.map((call) => ({
      date: call.body?.date,
      data: call.body?.data,
    }))).toEqual([first, second, second, third].map((candidate) => ({
      date: candidate.date,
      data: candidate.data,
    })))
    expect(view.react).not.toHaveBeenCalled()
  })
})
