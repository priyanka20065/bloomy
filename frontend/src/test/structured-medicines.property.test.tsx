// Feature: phase-8-medical-care, Property 17: Structured medicine mode is monotonic and controls Home fallback
import { act, renderHook, waitFor } from '@testing-library/react'
import fc from 'fast-check'
import type { PropsWithChildren } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { distinctLegacyMedicineNames, useHomeMedicines } from '../lib/hooks/useHomeMedicines'
import { useMedicines } from '../lib/hooks/useMedicines'
import type { MedicineDraft } from '../lib/medicines'
import type { RecordView } from '../lib/records'

/**
 * **Validates: Requirements 6.1, 6.15, 6.16, 6.17, 6.18, 6.19, 6.20, 6.21, 6.22, 14.7**
 *
 * Each run mounts a real hook against an in-memory Record/Profile API. The backend half of the
 * property (true-to-false/absent rejected) is covered by the task 2.12 MockMvc examples.
 */

type Row = RecordView<Record<string, unknown>>
type Event = 'post-ok' | 'post-fail' | 'patch-ok' | 'patch-fail' | 'get-log'

const NOW = new Date(2026, 2, 12, 12, 0, 0, 0)

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const requestUrl = (input: RequestInfo | URL): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url

const medicineRow = (n: number): Row => ({
  id: `123e4567-e89b-12d3-a456-${String(426614177000 + n)}`,
  type: 'medicine',
  clientId: `medicine-seed-${n}`,
  date: null,
  data: { name: `Seeded ${n}`, kind: 'medicine', scheduleMode: 'scheduled', times: ['08:00'], status: 'active' },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

/** In-memory API that records an ordered event log and every profile PATCH body. */
function fakeApi(profile: Record<string, unknown>, seed: Row[]) {
  const user = {
    id: 'user-1',
    email: 'mode@example.com',
    name: 'Mode User',
    profile: { onboardingCompleted: true, ...profile } as Record<string, unknown>,
  }
  const store = structuredClone(seed)
  const events: Event[] = []
  const patches: unknown[] = []
  const fail = { post: 0, patch: 0 }
  let n = 0
  localStorage.setItem('bloomly.token', 'structured-mode-token')
  localStorage.setItem('bloomly.user', JSON.stringify(user))
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(requestUrl(input), 'https://bloomly.test')
    const method = init?.method ?? 'GET'
    const body = init?.body === undefined ? null : (JSON.parse(String(init.body)) as Record<string, unknown>)
    if (url.pathname === '/api/me/profile' && method === 'PATCH' && body) {
      patches.push(structuredClone(body))
      if (fail.patch > 0) {
        fail.patch -= 1
        events.push('patch-fail')
        return jsonResponse({ error: 'private server detail' }, 503)
      }
      events.push('patch-ok')
      user.profile = { ...user.profile, ...body }
      return jsonResponse(structuredClone(user))
    }
    const match = /^\/api\/records\/(medicine_log|medicine)$/.exec(url.pathname)
    if (!match) return jsonResponse({ error: 'Unexpected request' }, 404)
    const type = match[1]
    if (method === 'GET') {
      if (type === 'medicine_log') events.push('get-log')
      return jsonResponse(structuredClone(store.filter((row) => row.type === type)))
    }
    if (method === 'POST' && body) {
      if (fail.post > 0) {
        fail.post -= 1
        events.push('post-fail')
        return jsonResponse({ error: 'private server detail' }, 503)
      }
      n += 1
      const stamp = new Date(NOW.getTime() + n * 1000).toISOString()
      const row: Row = {
        id: `123e4567-e89b-12d3-a456-${String(426614178000 + n)}`,
        type,
        clientId: String(body.clientId),
        date: typeof body.date === 'string' ? body.date : null,
        data: structuredClone(body.data) as Record<string, unknown>,
        createdAt: stamp,
        updatedAt: stamp,
      }
      store.push(row)
      if (type === 'medicine') events.push('post-ok')
      return jsonResponse(structuredClone(row))
    }
    return jsonResponse({ error: 'Unexpected method' }, 405)
  }))
  return { user, events, patches, fail }
}

const legacyNames = fc.array(fc.stringMatching(/^[A-Za-z ]{0,12}$/), { maxLength: 5 })

function resetEnv() {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  localStorage.clear()
})

afterEach(() => {
  vi.useRealTimers()
  resetEnv()
})

describe('Property 17: Structured medicine mode is monotonic and controls Home fallback', () => {
  it('writes only structuredMedicines=true, only after a saved medicine, and never regresses', async () => {
    type Action = 'create' | 'createFail' | 'patchFail'
    await fc.assert(
      fc.asyncProperty(
        fc.boolean(),
        legacyNames,
        fc.array(fc.constantFrom<Action>('create', 'createFail', 'patchFail'), { minLength: 1, maxLength: 4 }),
        async (initial, names, actions) => {
          const api = fakeApi({ structuredMedicines: initial, medicines: names }, [])
          const bus = createReactionBus()
          vi.spyOn(bus, 'react').mockReturnValue(1)
          const wrapper = ({ children }: PropsWithChildren) => (
            <AuthProvider>
              <BunnyBusProvider bus={bus}>{children}</BunnyBusProvider>
            </AuthProvider>
          )
          const view = renderHook(() => useMedicines(), { wrapper })
          try {
            await waitFor(() => expect(view.result.current.loading).toBe(false))
            let saved = 0
            for (const [i, action] of actions.entries()) {
              if (action === 'patchFail') {
                api.fail.patch += 1
                continue
              }
              if (action === 'createFail') api.fail.post = 1
              const draft: MedicineDraft = {
                name: `Medicine ${i}`,
                kind: 'medicine',
                scheduleMode: 'scheduled',
                times: ['08:00'],
                startDate: '2026-03-01',
                status: 'active',
              }
              await act(async () => {
                const result = await view.result.current.create(draft)
                expect(result === null).toBe(action === 'createFail')
              })
              if (action === 'create') saved += 1
            }

            // Only ever `true`, never false or any other profile key.
            for (const body of api.patches) expect(body).toEqual({ structuredMedicines: true })
            // No PATCH before the first successfully returned Medicine_Record.
            const firstPatch = api.events.findIndex((e) => e === 'patch-ok' || e === 'patch-fail')
            if (firstPatch >= 0) expect(api.events.slice(0, firstPatch)).toContain('post-ok')
            // A profile already in structured mode is never patched again.
            if (initial) expect(api.patches).toHaveLength(0)
            if (!initial && saved === 0) expect(api.patches).toHaveLength(0)
            // Server flag is monotonic: true if it started true or any patch succeeded.
            expect(api.user.profile.structuredMedicines).toBe(initial || api.events.includes('patch-ok'))
            // The legacy profile array is never rewritten.
            expect(api.user.profile.medicines).toEqual(names)
            expect(view.result.current.structuredMode).toBe(initial || saved > 0)
          } finally {
            view.unmount()
            resetEnv()
          }
        },
      ),
      { numRuns: 100 },
    )
  }, 60_000)

  it('uses legacy names exactly while not structured and only structured data once structured', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom<boolean | undefined>(true, false, undefined),
        legacyNames,
        fc.integer({ min: 0, max: 2 }),
        async (flag, names, count) => {
          const profile: Record<string, unknown> = { medicines: names }
          if (flag !== undefined) profile.structuredMedicines = flag
          const api = fakeApi(profile, Array.from({ length: count }, (_, i) => medicineRow(i)))
          const wrapper = ({ children }: PropsWithChildren) => <AuthProvider>{children}</AuthProvider>
          const view = renderHook(() => useHomeMedicines(), { wrapper })
          try {
            await waitFor(() => expect(view.result.current.loading).toBe(false))
            const home = view.result.current
            const structured = flag === true || count > 0
            expect(home.effectiveStructuredMode).toBe(structured)
            if (structured) {
              expect(home.mode).toBe('structured')
              expect(home.legacyNames).toEqual([])
              expect(home.actions).not.toBeNull()
              expect(home.medicines).toHaveLength(count)
              expect(home.structuredEmpty).toBe(count === 0)
            } else {
              expect(home.mode).toBe('legacy')
              expect(home.legacyNames).toEqual(distinctLegacyMedicineNames(names))
              expect(home.actions).toBeNull()
              expect(home.today).toEqual([])
              expect(home.structuredEmpty).toBe(false)
              expect(api.events).not.toContain('get-log')
            }
            // Home never writes the flag.
            expect(api.patches).toHaveLength(0)
          } finally {
            view.unmount()
            resetEnv()
          }
        },
      ),
      { numRuns: 100 },
    )
  }, 60_000)
})
