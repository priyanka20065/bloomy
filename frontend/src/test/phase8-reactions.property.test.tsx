// Feature: phase-8-medical-care, Property 19: Success reactions are factual and privacy-preserving
import { act, renderHook, waitFor } from '@testing-library/react'
import fc from 'fast-check'
import type { PropsWithChildren } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { MEDICAL_HISTORY_CREATED_REACTION_LINE, useMedicalHistory } from '../lib/hooks/useMedicalHistory'
import { useMedicines } from '../lib/hooks/useMedicines'
import { VAULT_CREATE_REACTION_LINE } from '../lib/hooks/useVault'
import { CARE_REACTION_LINES } from '../lib/medicines'
import type { RecordView } from '../lib/records'

/**
 * **Validates: Requirements 5.14, 13.1, 13.2, 13.6, 13.7, 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 17.7**
 *
 * The pure property runs 100 times over every Phase 8 success line. The hook-driven properties
 * mount a real hook per run against an in-memory Record API, so they use 25 runs each to keep
 * the file well under a few seconds. The vault hook needs WebCrypto key derivation and
 * encrypted uploads per run, so its fixed line is covered by the pure property and its
 * create-only reaction by the existing vault hook tests.
 */

type Row = RecordView<Record<string, unknown>>

const ADVICE = /dose|diagnos|treat|interact|adheren|should|recommend/i
const PHASE8_LINES = [CARE_REACTION_LINES.taken, MEDICAL_HISTORY_CREATED_REACTION_LINE, VAULT_CREATE_REACTION_LINE]
const NOW = new Date(2026, 2, 12, 12, 0, 0, 0)
const MEDICINE_ID = '123e4567-e89b-12d3-a456-426614174001'

/** User text wrapped in a sentinel so a leak can never be an accidental substring of fixed copy. */
const userText = fc.stringMatching(/^[A-Za-z0-9 ]{1,24}$/).map((s) => `Zq7 ${s.trim() || 'x'} 7qZ`)

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const requestUrl = (input: RequestInfo | URL): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url

/** In-memory Record API: per-type stores, a queue of failing POSTs, and clientId idempotency. */
function fakeApi(seed: Row[]) {
  const store = structuredClone(seed)
  const fail = { post: 0 }
  let n = 0
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(requestUrl(input), 'https://bloomly.test')
    const method = init?.method ?? 'GET'
    const body = init?.body === undefined ? null : (JSON.parse(String(init.body)) as Record<string, unknown>)
    const match = /^\/api\/records\/([a-z_]+)(?:\/([^/]+))?$/.exec(url.pathname)
    if (!match) return jsonResponse({ error: 'Unexpected request' }, 404)
    const [, type, id] = match
    if (method === 'GET') return jsonResponse(store.filter((row) => row.type === type))
    if (method === 'POST' && body) {
      if (fail.post > 0) {
        fail.post -= 1
        return jsonResponse({ error: 'private server detail' }, 503)
      }
      n += 1
      const stamp = new Date(NOW.getTime() + n * 1000).toISOString()
      const row: Row = {
        id: `123e4567-e89b-12d3-a456-${String(426614176000 + n)}`,
        type,
        clientId: String(body.clientId),
        date: typeof body.date === 'string' ? body.date : null,
        data: structuredClone(body.data) as Record<string, unknown>,
        createdAt: stamp,
        updatedAt: stamp,
      }
      store.push(row)
      return jsonResponse(row)
    }
    const index = store.findIndex((row) => row.id === id)
    if (index < 0) return jsonResponse({ error: 'missing' }, 404)
    if (method === 'PUT' && body) {
      store[index] = { ...store[index], data: structuredClone(body.data) as Record<string, unknown> }
      return jsonResponse(store[index])
    }
    if (method === 'DELETE') {
      store.splice(index, 1)
      return new Response(null, { status: 204 })
    }
    return jsonResponse({ error: 'Unexpected method' }, 405)
  }))
  return fail
}

function mount<T>(useHook: () => T, profile: Record<string, unknown>) {
  localStorage.setItem('bloomly.token', 'phase8-reaction-token')
  localStorage.setItem('bloomly.user', JSON.stringify({
    id: 'user-1',
    email: 'reactions@example.com',
    name: 'Reaction User',
    profile: { onboardingCompleted: true, ...profile },
  }))
  const bus = createReactionBus()
  const react = vi.spyOn(bus, 'react').mockReturnValue(1)
  const wrapper = ({ children }: PropsWithChildren) => (
    <AuthProvider>
      <BunnyBusProvider bus={bus}>{children}</BunnyBusProvider>
    </AuthProvider>
  )
  return { ...renderHook(useHook, { wrapper }), react }
}

/** Shared privacy and safety checks for every recorded reaction call. */
function expectSafe(calls: unknown[][], privateValues: readonly string[]) {
  const emitted = JSON.stringify(calls).toLowerCase()
  for (const value of privateValues) expect(emitted).not.toContain(value.toLowerCase())
  for (const [, opts] of calls) expect((opts as { line: string }).line).not.toMatch(ADVICE)
}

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

describe('Property 19: Phase 8 success reactions', () => {
  it('uses fixed lines that never contain user strings or advice terms', () => {
    fc.assert(
      fc.property(fc.array(userText, { minLength: 1, maxLength: 8 }), (strings) => {
        for (const line of PHASE8_LINES) {
          expect(line).not.toMatch(ADVICE)
          for (const value of strings) expect(line.toLowerCase()).not.toContain(value.toLowerCase())
        }
        // Identifier independence: the lines are module constants, unchanged by any input.
        expect(PHASE8_LINES).toEqual([CARE_REACTION_LINES.taken, MEDICAL_HISTORY_CREATED_REACTION_LINE, VAULT_CREATE_REACTION_LINE])
      }),
      { numRuns: 100 },
    )
  })

  it('reacts Happy exactly once per successful taken mark and never for failures, skips, or edits', async () => {
    type MedAction = 'taken' | 'takenFail' | 'skipped' | 'edit'
    await fc.assert(
      fc.asyncProperty(
        userText,
        userText,
        fc.array(fc.constantFrom<MedAction>('taken', 'takenFail', 'skipped', 'edit'), { minLength: 1, maxLength: 3 }),
        async (name, note, actions) => {
          const fail = fakeApi([{
            id: MEDICINE_ID,
            type: 'medicine',
            clientId: `medicine-${MEDICINE_ID}`,
            date: null,
            data: { name, kind: 'medicine', scheduleMode: 'scheduled', times: ['08:00'], status: 'active' },
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          }])
          const view = mount(() => useMedicines(), { structuredMedicines: true, medicines: [] })
          try {
            await waitFor(() => expect(view.result.current.loading).toBe(false))
            const occurrence = () => view.result.current.today[0]
            const clear = async () => {
              const log = occurrence().log
              if (log) await act(async () => { expect(await view.result.current.undo(log)).toBe(true) })
            }
            let expected = 0
            for (const action of actions) {
              if (action === 'edit') {
                if (!occurrence().log) {
                  await act(async () => { expect(await view.result.current.mark(occurrence(), 'skipped')).not.toBeNull() })
                }
                await act(async () => {
                  expect(await view.result.current.editLog(occurrence().log!, { status: 'taken', note })).not.toBeNull()
                })
                continue
              }
              await clear()
              if (action === 'takenFail') fail.post = 1
              const status = action === 'skipped' ? 'skipped' : 'taken'
              await act(async () => {
                const saved = await view.result.current.mark(occurrence(), status)
                expect(saved === null).toBe(action === 'takenFail')
              })
              if (action === 'taken') expected += 1
            }
            expect(view.react.mock.calls).toEqual(
              Array.from({ length: expected }, () => ['happy', { line: CARE_REACTION_LINES.taken }]),
            )
            expectSafe(view.react.mock.calls, [name, note])
          } finally {
            view.unmount()
            resetEnv()
          }
        },
      ),
      { numRuns: 25 },
    )
  })

  it('reacts Motivational exactly once per successful new history save and never for failures', async () => {
    type HistAction = 'create' | 'createFail' | 'invalid'
    await fc.assert(
      fc.asyncProperty(
        fc.record({ title: userText, clinician: userText, place: userText, notes: userText }),
        fc.array(fc.constantFrom<HistAction>('create', 'createFail', 'invalid'), { minLength: 1, maxLength: 3 }),
        async (details, actions) => {
          const fail = fakeApi([])
          const view = mount(() => useMedicalHistory(), {})
          try {
            await waitFor(() => {
              expect(view.result.current.loading).toBe(false)
              expect(view.result.current.relatedLoading).toBe(false)
            })
            let expected = 0
            for (const action of actions) {
              if (action === 'createFail') fail.post = 1
              const draft = action === 'invalid'
                ? { kind: 'condition' as const, title: '   ', notes: details.notes }
                : { kind: 'condition' as const, ...details }
              await act(async () => {
                const saved = await view.result.current.create(draft)
                expect(saved === null).toBe(action !== 'create')
              })
              if (action === 'create') expected += 1
            }
            expect(view.react.mock.calls).toEqual(
              Array.from({ length: expected }, () => ['motivational', { line: MEDICAL_HISTORY_CREATED_REACTION_LINE }]),
            )
            expectSafe(view.react.mock.calls, Object.values(details))
          } finally {
            view.unmount()
            resetEnv()
          }
        },
      ),
      { numRuns: 25 },
    )
  })
})
