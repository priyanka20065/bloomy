import { act, renderHook, waitFor } from '@testing-library/react'
import fc from 'fast-check'
import type { PropsWithChildren } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { buildUserMessage, type ChatMessage } from '../lib/conversation'
import {
  CHAT_ERRORS,
  CHAT_REPLY_REACTION_LINE,
  CHAT_THINKING_LINE,
  useChat,
} from '../lib/hooks/useChat'
import type { RecordView } from '../lib/records'

type Row = RecordView<Record<string, unknown>>
type Body = Record<string, unknown>
interface Call { method: string; path: string; body: Body | null }
/** A failed response; `commit` stores the write first, as when only the response is lost. */
interface Failure { status: number; code?: string; commit?: boolean }

const CONV_ID = '123e4567-e89b-12d3-a456-426614175001'
const OTHER_ID = '123e4567-e89b-12d3-a456-426614175002'
const SEEDED_AT = '2026-01-01T00:00:00.000Z'

const mid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const requestUrl = (input: RequestInfo | URL): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url

function conversationRow(
  id: string,
  count: number,
  { userOnly = false, updatedAt = SEEDED_AT }: { userOnly?: boolean; updatedAt?: string } = {},
): Row {
  const messages: ChatMessage[] = Array.from({ length: count }, (_, i) => ({
    mid: mid(i + 1),
    role: userOnly || i % 2 === 0 ? 'user' : 'assistant',
    text: `Earlier ${i + 1}`,
    at: SEEDED_AT,
  }))
  return {
    id,
    type: 'conversation',
    clientId: `conversation:${id}`,
    date: null,
    data: { title: `Chat ${id.slice(-1)}`, messages, archived: false },
    createdAt: SEEDED_AT,
    updatedAt,
  }
}

function memoryRow(n: number, data: Body): Row {
  return {
    id: `123e4567-e89b-12d3-a456-42661417610${n}`,
    type: 'memory',
    clientId: `memory-${n}`,
    date: null,
    data: { pinned: false, archived: false, useAsContext: false, ...data },
    createdAt: SEEDED_AT,
    updatedAt: SEEDED_AT,
  }
}

/** In-memory AI status/chat and Record API with user-scoped clientId idempotency. */
function fakeServer(seed: {
  chat?: boolean | 'fail'
  conversations?: readonly Row[]
  memories?: readonly Row[]
} = {}) {
  const calls: Call[] = []
  const conversations: Row[] = structuredClone([...(seed.conversations ?? [])])
  const memories: Row[] = structuredClone([...(seed.memories ?? [])])
  const chatQueue: Array<{ reply: string } | Failure> = []
  const saveFailures: Failure[] = []
  let gate: Promise<void> | null = null
  let replies = 0
  let writes = 0

  localStorage.setItem('bloomly.token', 'chat-test-token')

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(requestUrl(input), 'https://bloomly.test')
    const method = init?.method ?? 'GET'
    const body = init?.body === undefined ? null : JSON.parse(String(init.body)) as Body
    calls.push({ method, path: url.pathname, body })

    if (url.pathname === '/api/ai/status' && method === 'GET') {
      if (seed.chat === 'fail') return jsonResponse({ error: 'down' }, 503)
      return jsonResponse({ foodScan: false, transcribe: false, chat: seed.chat ?? true })
    }
    if (url.pathname === '/api/ai/chat' && method === 'POST') {
      if (gate) await gate
      const next = chatQueue.shift()
      if (next && 'status' in next) {
        return jsonResponse({ error: 'Private provider detail', code: next.code }, next.status)
      }
      replies += 1
      return jsonResponse({ reply: next?.reply ?? `Reply ${replies}`, provider: 'fake' })
    }

    const match = /^\/api\/records\/(conversation|memory)(?:\/([^/]+))?$/.exec(url.pathname)
    if (!match) return jsonResponse({ error: 'Unexpected request' }, 404)
    const store = match[1] === 'conversation' ? conversations : memories
    const id = match[2] === undefined ? null : decodeURIComponent(match[2])
    if (method === 'GET' && id === null) return jsonResponse(structuredClone(store))

    const failure = saveFailures.shift()
    if (failure && !failure.commit) return jsonResponse({ error: 'private detail' }, failure.status)
    writes += 1
    const stamp = new Date(Date.parse('2026-02-01T00:00:00.000Z') + writes * 1_000).toISOString()
    let saved: Row
    if (method === 'POST' && id === null && body) {
      const existing = store.find((row) => row.clientId === body.clientId)
      if (existing) {
        saved = existing
      } else {
        saved = {
          id: `123e4567-e89b-12d3-a456-${String(426614177000 + writes)}`,
          type: match[1],
          clientId: String(body.clientId),
          date: null,
          data: structuredClone(body.data) as Body,
          createdAt: stamp,
          updatedAt: stamp,
        }
        store.push(saved)
      }
    } else if (method === 'PUT' && body) {
      const index = store.findIndex((row) => row.id === id)
      if (index < 0) return jsonResponse({ error: 'missing' }, 404)
      store[index] = { ...store[index], data: structuredClone(body.data) as Body, updatedAt: stamp }
      saved = store[index]
    } else {
      return jsonResponse({ error: 'Unexpected method' }, 405)
    }
    if (failure) return jsonResponse({ error: 'private detail' }, failure.status)
    return jsonResponse(structuredClone(saved))
  })

  vi.stubGlobal('fetch', fetchMock)
  return {
    conversations,
    chatQueue,
    saveFailures,
    setGate: (next: Promise<void> | null) => { gate = next },
    chatBodies: () => calls
      .filter((c) => c.path === '/api/ai/chat')
      .map((c) => c.body),
    /** Every attempted record write, including failed ones, in request order. */
    writes: () => calls
      .filter((c) => c.method !== 'GET' && c.path.startsWith('/api/records/'))
      .map((c) => `${c.method} ${c.path}`),
    writeBodies: () => calls
      .filter((c) => c.method !== 'GET' && c.path.startsWith('/api/records/'))
      .map((c) => c.body),
  }
}

function mountChat() {
  const bus = createReactionBus()
  const hold = vi.spyOn(bus, 'hold')
  const react = vi.spyOn(bus, 'react').mockReturnValue(1)
  const wrapper = ({ children }: PropsWithChildren) => (
    <BunnyBusProvider bus={bus}>{children}</BunnyBusProvider>
  )
  const view = renderHook(() => useChat(), { wrapper })
  return { ...view, bus, hold, react }
}

type View = ReturnType<typeof mountChat>

const loaded = (view: View) => waitFor(() => expect(view.result.current.loading).toBe(false))

const send = async (view: View, text: string): Promise<boolean> => {
  let ok = false
  await act(async () => { ok = await view.result.current.send(text) })
  return ok
}

const retry = async (view: View): Promise<boolean> => {
  let ok = false
  await act(async () => { ok = await view.result.current.retryLast() })
  return ok
}

const roles = (view: View) => view.result.current.messages.map((m) => m.role)
const texts = (view: View) => view.result.current.messages.map((m) => m.text)
const storedMessages = (row: Row) => (row.data.messages as ChatMessage[])

const TALKING = ['talking', { line: CHAT_REPLY_REACTION_LINE, durationMs: 3000 }]
const THINKING = ['thinking', { line: CHAT_THINKING_LINE }]

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('useChat send, append and persist', () => {
  it('sends only message/history/memories, creates the record with a clientId, and holds then reacts once', async () => {
    const api = fakeServer({
      memories: [
        memoryRow(1, { text: 'Likes green tea', useAsContext: true }),
        memoryRow(2, { text: 'Archived note', useAsContext: true, archived: true }),
        memoryRow(3, { text: 'Not for chat', useAsContext: false }),
      ],
    })
    let open!: () => void
    api.setGate(new Promise<void>((resolve) => { open = resolve }))
    const view = mountChat()
    await loaded(view)
    expect(view.result.current.available).toBe(true)
    expect(view.result.current.active).toBeNull()

    let sent!: Promise<boolean>
    act(() => { sent = view.result.current.send('  Hello there  ') })
    // Pending: the user message shows and Bunny holds thinking while the reply is outstanding.
    await waitFor(() => expect(view.result.current.sending).toBe(true))
    expect(texts(view)).toEqual(['Hello there'])
    expect(view.bus.getSnapshot()).toMatchObject({ state: 'thinking', source: 'held', line: CHAT_THINKING_LINE })
    expect(view.react).not.toHaveBeenCalled()

    open()
    await act(async () => { expect(await sent).toBe(true) })

    const [body] = api.chatBodies()
    expect(Object.keys(body!).sort()).toEqual(['history', 'memories', 'message'])
    expect(body).toEqual({ message: 'Hello there', history: [], memories: ['Likes green tea'] })

    expect(api.writes()).toEqual(['POST /api/records/conversation'])
    const created = api.writeBodies()[0]!
    expect(created.clientId).toMatch(/^conversation:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    expect(created.data).toMatchObject({ title: 'Hello there', archived: false })
    expect(storedMessages(api.conversations[0]).map((m) => [m.role, m.text]))
      .toEqual([['user', 'Hello there'], ['assistant', 'Reply 1']])

    expect(roles(view)).toEqual(['user', 'assistant'])
    expect(texts(view)).toEqual(['Hello there', 'Reply 1'])
    expect(view.result.current.active?.id).toBe(api.conversations[0].id)
    expect(view.result.current.conversations).toHaveLength(1)
    expect(view.result.current).toMatchObject({ sending: false, error: null, canRetry: false })

    expect(view.hold.mock.calls).toEqual([THINKING])
    expect(view.react.mock.calls).toEqual([TALKING])
    expect(view.bus.getSnapshot().source).toBe('ambient')
    expect(JSON.stringify(view.react.mock.calls)).not.toContain('Hello there')
  })

  it('updates the same record on the next send with the earlier turns as history', async () => {
    const api = fakeServer()
    const view = mountChat()
    await loaded(view)
    expect(await send(view, 'Hello')).toBe(true)
    const id = api.conversations[0].id
    expect(await send(view, 'Second')).toBe(true)

    expect(api.chatBodies()[1]).toEqual({
      message: 'Second',
      history: [{ role: 'user', text: 'Hello' }, { role: 'assistant', text: 'Reply 1' }],
      memories: [],
    })
    expect(api.writes()).toEqual(['POST /api/records/conversation', `PUT /api/records/conversation/${id}`])
    expect(Object.keys(api.writeBodies()[1]!)).toEqual(['data'])
    expect(api.conversations).toHaveLength(1)
    expect(storedMessages(api.conversations[0]).map((m) => m.text)).toEqual(['Hello', 'Reply 1', 'Second', 'Reply 2'])
    expect(view.result.current.conversations).toHaveLength(1)
    expect(texts(view)).toEqual(['Hello', 'Reply 1', 'Second', 'Reply 2'])
    expect(view.react.mock.calls).toEqual([TALKING, TALKING])
  })

  it('opens the latest conversation, switches, and starts a new one', async () => {
    const api = fakeServer({
      conversations: [
        conversationRow(CONV_ID, 2),
        conversationRow(OTHER_ID, 1, { updatedAt: '2026-01-02T00:00:00.000Z' }),
      ],
    })
    const view = mountChat()
    await loaded(view)
    expect(view.result.current.active?.id).toBe(OTHER_ID)
    expect(texts(view)).toEqual(['Earlier 1'])

    act(() => view.result.current.openConversation(CONV_ID))
    expect(texts(view)).toEqual(['Earlier 1', 'Earlier 2'])

    act(() => view.result.current.startNew())
    expect(view.result.current.active).toBeNull()
    expect(view.result.current.messages).toEqual([])

    expect(await send(view, 'Fresh start')).toBe(true)
    expect(api.writes()).toEqual(['POST /api/records/conversation'])
    expect(api.chatBodies()[0]).toEqual({ message: 'Fresh start', history: [], memories: [] })
    expect(view.result.current.conversations).toHaveLength(3)
  })
})

describe('useChat unavailable and failures', () => {
  it('makes no chat request and no record write when chat is disabled at load', async () => {
    const api = fakeServer({ chat: false })
    const view = mountChat()
    await loaded(view)
    expect(view.result.current).toMatchObject({ available: false, unavailable: true })

    expect(await send(view, 'Hello')).toBe(false)
    expect(await retry(view)).toBe(false)
    expect(api.chatBodies()).toEqual([])
    expect(api.writes()).toEqual([])
    expect(view.result.current.messages).toEqual([])
    expect(view.result.current).toMatchObject({ sending: false, canRetry: false })
    expect(view.hold).not.toHaveBeenCalled()
    expect(view.react).not.toHaveBeenCalled()
  })

  it('shows the load error and sends nothing when status cannot be read', async () => {
    const api = fakeServer({ chat: 'fail' })
    const view = mountChat()
    await loaded(view)
    expect(view.result.current).toMatchObject({ available: null, unavailable: false, error: CHAT_ERRORS.load })
    expect(await send(view, 'Hello')).toBe(false)
    expect(api.chatBodies()).toEqual([])
    expect(api.writes()).toEqual([])
  })

  it('turns unavailable on ai_disabled, keeps the message, and writes nothing', async () => {
    const api = fakeServer()
    api.chatQueue.push({ status: 503, code: 'ai_disabled' })
    const view = mountChat()
    await loaded(view)

    expect(await send(view, 'Are you there?')).toBe(false)
    expect(view.result.current).toMatchObject({ available: false, unavailable: true, error: null, canRetry: false })
    expect(view.result.current.messages.map((m) => [m.role, m.text])).toEqual([['user', 'Are you there?']])
    expect(view.hold.mock.calls).toEqual([THINKING])
    expect(view.bus.getSnapshot().source).toBe('ambient')

    expect(await send(view, 'Again')).toBe(false)
    expect(await retry(view)).toBe(false)
    expect(api.chatBodies()).toHaveLength(1)
    expect(api.writes()).toEqual([])
    expect(view.react).not.toHaveBeenCalled()
  })

  it.each([
    { name: 'rate_limited', failure: { status: 429, code: 'rate_limited' }, copy: CHAT_ERRORS.rateLimited },
    { name: 'ai_failed', failure: { status: 502, code: 'ai_failed' }, copy: CHAT_ERRORS.failed },
    { name: 'an uncoded server error', failure: { status: 500 }, copy: CHAT_ERRORS.failed },
  ])('keeps the message on $name and retries the same message once without duplicating', async ({ failure, copy }) => {
    const api = fakeServer({ conversations: [conversationRow(CONV_ID, 2)] })
    api.chatQueue.push(failure)
    const view = mountChat()
    await loaded(view)

    expect(await send(view, 'Please help')).toBe(false)
    expect(view.result.current).toMatchObject({ error: copy, canRetry: true, available: true, sending: false })
    expect(texts(view)).toEqual(['Earlier 1', 'Earlier 2', 'Please help'])
    expect(roles(view)).toEqual(['user', 'assistant', 'user'])
    const userMid = view.result.current.messages[2].mid
    expect(api.writes()).toEqual([])
    expect(view.react).not.toHaveBeenCalled()

    expect(await retry(view)).toBe(true)
    const [first, second] = api.chatBodies()
    expect(second).toEqual(first)
    expect(api.writes()).toEqual([`PUT /api/records/conversation/${CONV_ID}`])
    const stored = storedMessages(api.conversations[0])
    expect(stored.map((m) => m.text)).toEqual(['Earlier 1', 'Earlier 2', 'Please help', 'Reply 1'])
    expect(stored[2].mid).toBe(userMid)
    expect(texts(view)).toEqual(['Earlier 1', 'Earlier 2', 'Please help', 'Reply 1'])
    expect(view.result.current).toMatchObject({ error: null, canRetry: false })
    expect(view.react.mock.calls).toEqual([TALKING])
  })

  it('never invents a reply when the server returns an empty one', async () => {
    const api = fakeServer()
    api.chatQueue.push({ reply: '   ' })
    const view = mountChat()
    await loaded(view)
    expect(await send(view, 'Hello')).toBe(false)
    expect(view.result.current.messages.map((m) => [m.role, m.text])).toEqual([['user', 'Hello']])
    expect(view.result.current).toMatchObject({ error: CHAT_ERRORS.failed, canRetry: true })
    expect(api.writes()).toEqual([])
    expect(view.react).not.toHaveBeenCalled()
  })

  it('keeps the reply on a save failure and retry only re-saves with the same clientId', async () => {
    const api = fakeServer()
    // The server stores the record but the response is lost, so the retry must not duplicate it.
    api.saveFailures.push({ status: 500, commit: true })
    const view = mountChat()
    await loaded(view)

    expect(await send(view, 'Save me')).toBe(false)
    expect(view.result.current.messages.map((m) => [m.role, m.text])).toEqual([['user', 'Save me'], ['assistant', 'Reply 1']])
    expect(view.result.current).toMatchObject({ error: CHAT_ERRORS.save, canRetry: true })
    expect(view.react.mock.calls).toEqual([TALKING])

    expect(await retry(view)).toBe(true)
    expect(api.chatBodies()).toHaveLength(1)
    expect(api.writes()).toEqual(['POST /api/records/conversation', 'POST /api/records/conversation'])
    const [firstBody, secondBody] = api.writeBodies()
    expect(secondBody!.clientId).toBe(firstBody!.clientId)
    expect(api.conversations).toHaveLength(1)
    expect(view.result.current.conversations).toHaveLength(1)
    expect(view.result.current.active?.id).toBe(api.conversations[0].id)
    expect(texts(view)).toEqual(['Save me', 'Reply 1'])
    expect(view.result.current).toMatchObject({ error: null, canRetry: false })
    expect(view.react.mock.calls).toEqual([TALKING])
  })
})

describe('useChat rollover', () => {
  it('fills a 38-message conversation to 40, then rolls over to a new record', async () => {
    const api = fakeServer({ conversations: [conversationRow(CONV_ID, 38)] })
    const view = mountChat()
    await loaded(view)

    expect(await send(view, 'Fits')).toBe(true)
    expect(storedMessages(api.conversations[0])).toHaveLength(40)
    expect(await send(view, 'Next')).toBe(true)
    expect(api.writes()).toEqual([`PUT /api/records/conversation/${CONV_ID}`, 'POST /api/records/conversation'])
    expect(api.conversations).toHaveLength(2)
    expect(storedMessages(api.conversations[1]).map((m) => m.text)).toEqual(['Next', 'Reply 2'])
  })

  it('rolls over at 39 messages and a retry reuses the same new target', async () => {
    const api = fakeServer({ conversations: [conversationRow(CONV_ID, 39)] })
    api.chatQueue.push({ status: 502, code: 'ai_failed' })
    const view = mountChat()
    await loaded(view)
    expect(view.result.current.active?.id).toBe(CONV_ID)

    expect(await send(view, 'New topic')).toBe(false)
    expect(view.result.current.active).toBeNull()
    expect(texts(view)).toEqual(['New topic'])

    expect(await retry(view)).toBe(true)
    expect(api.chatBodies()).toEqual([
      { message: 'New topic', history: [], memories: [] },
      { message: 'New topic', history: [], memories: [] },
    ])
    expect(api.writes()).toEqual(['POST /api/records/conversation'])
    expect(api.conversations).toHaveLength(2)
    expect(storedMessages(api.conversations[0])).toHaveLength(39)
    expect(view.result.current.active?.id).toBe(api.conversations[1].id)
    expect(texts(view)).toEqual(['New topic', 'Reply 1'])
    expect(view.result.current.conversations).toHaveLength(2)
  })
})

type Action = { kind: 'send'; text: string } | { kind: 'retry' } | { kind: 'startNew' }

const textArb = fc.oneof(
  fc.string({ maxLength: 30 }),
  fc.constantFrom('   ', '\n\t '),
  fc.string({ minLength: 1, maxLength: 20 }).map((s) => `Hi ${s}`),
)
const actionArb: fc.Arbitrary<Action> = fc.oneof(
  textArb.map((text): Action => ({ kind: 'send', text })),
  fc.constant<Action>({ kind: 'retry' }),
  fc.constant<Action>({ kind: 'startNew' }),
)

describe('Property 5', () => {
  it('an unavailable assistant sends nothing and invents nothing', async () => {
    // Feature: phase-9-assistant-planner, Property 5: An unavailable assistant sends nothing and invents nothing
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom<'disabledAtLoad' | 'aiDisabledOnChat'>('disabledAtLoad', 'aiDisabledOnChat'),
        fc.boolean(),
        fc.array(actionArb, { minLength: 1, maxLength: 4 }),
        async (mode, seeded, actions) => {
          const api = fakeServer({
            chat: mode === 'aiDisabledOnChat',
            conversations: seeded ? [conversationRow(CONV_ID, 2, { userOnly: true })] : [],
          })
          // Only one ai_disabled is queued: any further chat call would get a reply and fail below.
          if (mode === 'aiDisabledOnChat') api.chatQueue.push({ status: 503, code: 'ai_disabled' })
          const view = mountChat()
          try {
            await loaded(view)
            let reached: string | null = null
            let visible = false
            for (const action of actions) {
              if (action.kind === 'send') {
                const expected = buildUserMessage(action.text)?.text ?? null
                const before = api.chatBodies().length
                // Every send returns false, so the screen keeps the typed draft.
                expect(await send(view, action.text)).toBe(false)
                const after = api.chatBodies().length
                if (mode === 'aiDisabledOnChat' && reached === null && expected !== null) {
                  expect(after).toBe(before + 1)
                  const last = view.result.current.messages.at(-1)
                  expect(last).toMatchObject({ role: 'user', text: expected })
                  reached = last!.mid
                  visible = true
                } else {
                  expect(after).toBe(before)
                }
              } else if (action.kind === 'retry') {
                expect(await retry(view)).toBe(false)
              } else {
                act(() => view.result.current.startNew())
                visible = false
              }
              expect(view.result.current.messages.filter((m) => m.role === 'assistant')).toEqual([])
              if (visible) expect(view.result.current.messages.some((m) => m.mid === reached)).toBe(true)
              expect(view.result.current.unavailable).toBe(mode === 'disabledAtLoad' || reached !== null)
            }
            expect(api.chatBodies()).toHaveLength(mode === 'disabledAtLoad' || reached === null ? 0 : 1)
            expect(api.writes()).toEqual([])
            expect(api.conversations.flatMap(storedMessages).filter((m) => m.role === 'assistant')).toEqual([])
            expect(view.react).not.toHaveBeenCalled()
          } finally {
            view.unmount()
            vi.unstubAllGlobals()
            vi.restoreAllMocks()
            localStorage.clear()
          }
        },
      ),
      { numRuns: 100 },
    )
  }, 60_000)
})
