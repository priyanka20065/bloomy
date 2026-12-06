// Feature: phase-9-assistant-planner, Property 13: Success reactions are factual and privacy-preserving
import { act, renderHook, waitFor } from '@testing-library/react'
import fc from 'fast-check'
import type { PropsWithChildren } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BUNNY_LINES } from '../lib/bunny/lines'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { CHAT_REPLY_REACTION_LINE, CHAT_THINKING_LINE, useChat } from '../lib/hooks/useChat'
import { CHECK_IN_REACTION, useDailyCheckIn } from '../lib/hooks/useDailyCheckIn'
import { MEMORY_CREATED_REACTION_LINE, useMemories } from '../lib/hooks/useMemories'
import type { RecordView } from '../lib/records'

/**
 * **Validates: Requirements 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 17.7**
 *
 * The pure property runs 100 times over every fixed Phase 9 reaction line. The hook-driven
 * properties mount a real hook per run against an in-memory API (status, chat and records), so
 * they use 25 runs each to keep the file fast; the reaction lines themselves are fixed module
 * constants covered by the 100-run property.
 */

type Row = RecordView<Record<string, unknown>>
type Body = Record<string, unknown>

const ADVICE = /dose|diagnos|treat|prescri|interact|adheren|should|recommend/i
const STAMP = '2026-01-01T00:00:00.000Z'
const MEMORY_ID = '123e4567-e89b-12d3-a456-426614178001'
const FIXED_LINES = [
  CHAT_THINKING_LINE,
  CHAT_REPLY_REACTION_LINE,
  MEMORY_CREATED_REACTION_LINE,
  ...BUNNY_LINES[CHECK_IN_REACTION],
] as const

/** User text wrapped in a sentinel so a leak can never be an accidental substring of fixed copy. */
const userText = fc.stringMatching(/^[A-Za-z0-9 ]{1,24}$/).map((s) => `Zq7 ${s.trim() || 'x'} 7qZ`)

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const requestUrl = (input: RequestInfo | URL): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url

type ChatOutcome = 'ok' | 'ai_failed' | 'ai_disabled'

/**
 * In-memory AI status/chat and Record API. `ctl.writeFail` fails the next N record writes without
 * storing them; `ctl.chat` decides the next chat outcome. Replies echo the user text so a leak of
 * reply content into a reaction would be caught.
 */
function fakeApi(seed: Row[] = []) {
  const store: Row[] = structuredClone(seed)
  const ctl = { writeFail: 0, chat: 'ok' as ChatOutcome }
  let n = 0
  localStorage.setItem('bloomly.token', 'phase9-reaction-token')
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(requestUrl(input), 'https://bloomly.test')
    const method = init?.method ?? 'GET'
    const body = init?.body === undefined ? null : (JSON.parse(String(init.body)) as Body)
    if (url.pathname === '/api/ai/status') return jsonResponse({ foodScan: false, transcribe: false, chat: true })
    if (url.pathname === '/api/ai/chat' && method === 'POST') {
      if (ctl.chat === 'ai_disabled') return jsonResponse({ error: 'private detail', code: 'ai_disabled' }, 503)
      if (ctl.chat === 'ai_failed') return jsonResponse({ error: 'private detail', code: 'ai_failed' }, 502)
      return jsonResponse({ reply: `Reply ${String(body?.message ?? '')}`, provider: 'fake' })
    }
    const match = /^\/api\/records\/([a-z_]+)(?:\/([^/]+))?$/.exec(url.pathname)
    if (!match) return jsonResponse({ error: 'Unexpected request' }, 404)
    const [, type, id] = match
    if (method === 'GET') return jsonResponse(store.filter((row) => row.type === type))
    if (ctl.writeFail > 0) {
      ctl.writeFail -= 1
      return jsonResponse({ error: 'private server detail' }, 503)
    }
    n += 1
    const stamp = new Date(Date.parse(STAMP) + n * 1000).toISOString()
    if (method === 'POST' && body) {
      const existing = store.find((row) => row.type === type && row.clientId === body.clientId)
      if (existing) return jsonResponse(existing)
      const row: Row = {
        id: `123e4567-e89b-12d3-a456-${String(426614179000 + n)}`,
        type,
        clientId: String(body.clientId),
        date: typeof body.date === 'string' ? body.date : null,
        data: structuredClone(body.data) as Body,
        createdAt: stamp,
        updatedAt: stamp,
      }
      store.push(row)
      return jsonResponse(row)
    }
    const index = store.findIndex((row) => row.id === id)
    if (index < 0) return jsonResponse({ error: 'missing' }, 404)
    if (method === 'PUT' && body) {
      store[index] = { ...store[index], data: structuredClone(body.data) as Body, updatedAt: stamp }
      return jsonResponse(store[index])
    }
    return jsonResponse({ error: 'Unexpected method' }, 405)
  }))
  return ctl
}

function mount<T>(useHook: () => T) {
  const bus = createReactionBus()
  const react = vi.spyOn(bus, 'react').mockReturnValue(1)
  const hold = vi.spyOn(bus, 'hold')
  const wrapper = ({ children }: PropsWithChildren) => <BunnyBusProvider bus={bus}>{children}</BunnyBusProvider>
  return { ...renderHook(useHook, { wrapper }), react, hold }
}

/** Privacy and safety checks for every recorded reaction call. */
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

beforeEach(() => localStorage.clear())
afterEach(resetEnv)

describe('Property 13: Phase 9 success reactions', () => {
  it('uses fixed lines that never contain user strings or advice terms', () => {
    fc.assert(
      fc.property(fc.array(userText, { minLength: 1, maxLength: 8 }), (strings) => {
        for (const line of FIXED_LINES) {
          expect(line).not.toMatch(ADVICE)
          for (const value of strings) expect(line.toLowerCase()).not.toContain(value.toLowerCase())
        }
        // Identifier independence: the lines are module constants, unchanged by any input.
        expect(FIXED_LINES).toEqual([
          CHAT_THINKING_LINE, CHAT_REPLY_REACTION_LINE, MEMORY_CREATED_REACTION_LINE, ...BUNNY_LINES.motivational,
        ])
      }),
      { numRuns: 100 },
    )
  })

  it('reacts Motivational once per successful memory create, never for failures, edits or toggles', async () => {
    type MemAction = 'create' | 'createFail' | 'update' | 'toggle'
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.tuple(fc.constantFrom<MemAction>('create', 'createFail', 'update', 'toggle'), userText), { minLength: 1, maxLength: 3 }),
        userText,
        async (actions, seedText) => {
          const ctl = fakeApi([{
            id: MEMORY_ID, type: 'memory', clientId: 'memory-seed', date: null,
            data: { text: seedText, pinned: false, archived: false, useAsContext: false },
            createdAt: STAMP, updatedAt: STAMP,
          }])
          const view = mount(() => useMemories())
          try {
            await waitFor(() => expect(view.result.current.items).toHaveLength(1))
            let expected = 0
            for (const [action, text] of actions) {
              await act(async () => {
                if (action === 'update') {
                  expect(await view.result.current.update(MEMORY_ID, { text })).not.toBeNull()
                } else if (action === 'toggle') {
                  expect(await view.result.current.togglePin(MEMORY_ID)).toBe(true)
                } else {
                  if (action === 'createFail') ctl.writeFail = 1
                  const saved = await view.result.current.create({ text })
                  expect(saved === null).toBe(action === 'createFail')
                }
              })
              if (action === 'create') expected += 1
            }
            expect(view.react.mock.calls).toEqual(
              Array.from({ length: expected }, () => ['motivational', { line: MEMORY_CREATED_REACTION_LINE }]),
            )
            expectSafe(view.react.mock.calls, [seedText, ...actions.map(([, text]) => text)])
          } finally {
            view.unmount()
            resetEnv()
          }
        },
      ),
      { numRuns: 25 },
    )
  })

  it('holds Thinking per AI request and reacts Talking once per received reply only', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.tuple(fc.constantFrom<ChatOutcome>('ok', 'ai_failed', 'ai_disabled'), userText), { minLength: 1, maxLength: 3 }),
        async (actions) => {
          const ctl = fakeApi()
          const view = mount(() => useChat())
          try {
            await waitFor(() => {
              expect(view.result.current.loading).toBe(false)
              expect(view.result.current.available).toBe(true)
            })
            let replies = 0
            let requests = 0
            let disabled = false
            for (const [outcome, text] of actions) {
              ctl.chat = outcome
              await act(async () => {
                const ok = await view.result.current.send(text)
                expect(ok).toBe(!disabled && outcome === 'ok')
              })
              if (disabled) continue
              requests += 1
              if (outcome === 'ok') replies += 1
              if (outcome === 'ai_disabled') disabled = true
            }
            expect(view.react.mock.calls).toEqual(
              Array.from({ length: replies }, () => ['talking', { line: CHAT_REPLY_REACTION_LINE, durationMs: 3000 }]),
            )
            expect(view.hold.mock.calls).toEqual(
              Array.from({ length: requests }, () => ['thinking', { line: CHAT_THINKING_LINE }]),
            )
            const texts = actions.map(([, text]) => text)
            expectSafe(view.react.mock.calls, texts)
            expectSafe(view.hold.mock.calls, texts)
          } finally {
            view.unmount()
            resetEnv()
          }
        },
      ),
      { numRuns: 25 },
    )
  })

  it('reacts Motivational once per successful check-in save and never for failures', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.tuple(fc.boolean(), userText), { minLength: 1, maxLength: 3 }),
        async (actions) => {
          const ctl = fakeApi()
          const view = mount(() => useDailyCheckIn())
          try {
            await waitFor(() => expect(view.result.current.loading).toBe(false))
            let expected = 0
            for (const [succeed, notes] of actions) {
              if (!succeed) ctl.writeFail = 1
              await act(async () => {
                expect(await view.result.current.save({ mood: 'happy', energy: 3, notes })).toBe(succeed)
              })
              if (succeed) expected += 1
            }
            expect(view.react.mock.calls).toHaveLength(expected)
            for (const [kind, opts] of view.react.mock.calls) {
              expect(kind).toBe(CHECK_IN_REACTION)
              expect(BUNNY_LINES.motivational).toContain((opts as { line: string }).line)
            }
            expectSafe(view.react.mock.calls, actions.map(([, notes]) => notes))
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
