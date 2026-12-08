// Phase 9 task 12.2: Chat_Context and browser-persistence privacy audit for Chat, Voice Assistant,
// Remember This, Daily Check-in, and Weekly Planner. The fake API offers the user prohibited data
// (vault, medical history, medicines, labs, profile medical arrays, unincluded memories) tagged with
// PROHIBITED_ sentinels; every chat body, storage write, IndexedDB call, and console line is audited.
// Requirements 8.2, 8.3, 8.4, 8.5, 14.4, 14.5
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { App } from '../App'
import { DAILY_CHECK_IN_COPY } from '../components/wellness/DailyCheckIn'
import { ToastProvider } from '../components/ui/Toast'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { PLANNER_FOCUS_LABEL, PLANNER_FOCUS_SAVE } from '../lib/plannerCopy'
import { PLANNER_PAGE_COPY } from '../pages/WeeklyPlanner'

vi.mock('../lib/speech', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/speech')>()),
  supportsLiveTranscription: () => false,
}))

const SENTINEL = 'PROHIBITED_'
const AI_KEY = 'sk-PROHIBITED_fake_ai_key_9f2c'
const SESSION_TOKEN = 'main-session-token-7a1b'
const REPLY = 'Hello from Bunny'
const INCLUDED = 'Likes morning tea'
const MEMORY_DRAFT = 'Secret memory draft 41'
const CHECK_IN_NOTE = 'Secret reflection 52'
const FOCUS = 'Secret focus 63'
const AUTH_KEYS = [TOKEN_KEY, USER_KEY].sort()
const PROHIBITED_TYPES = /^\/api\/records\/(vault_item|medical_history|medicine|medicine_log|lab_result)$/

const USER: User = {
  id: 'u1', email: 'ana@example.com', name: 'Ana',
  profile: {
    onboardingCompleted: true,
    conditions: [`${SENTINEL}condition`], allergies: [`${SENTINEL}allergy`], medicines: [`${SENTINEL}profile_medicine`],
  },
}

interface Call { method: string; path: string; body: string }
let calls: Call[] = []
let store: Record<string, unknown[]> = {}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const requestUrl = (input: RequestInfo | URL): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
const view = (type: string, id: string, data: Record<string, unknown>, date: string | null = null, clientId: string | null = null) => ({
  id, type, clientId, date, data, createdAt: '2026-03-01T09:00:00Z', updatedAt: '2026-03-01T09:00:00Z',
})
const memory = (id: string, text: string, flags: { archived: boolean; useAsContext: boolean }) =>
  view('memory', id, { text, pinned: false, ...flags })

function seedStore(): Record<string, unknown[]> {
  return {
    vault_item: [view('vault_item', 'v1', { title: `${SENTINEL}vault`, category: 'insurance', tags: [], fileIds: [] })],
    medical_history: [view('medical_history', 'h1', { title: `${SENTINEL}history`, kind: 'condition' })],
    medicine: [view('medicine', 'md1', { name: `${SENTINEL}medicine`, kind: 'prescription', status: 'active' })],
    medicine_log: [view('medicine_log', 'ml1', { medicineId: 'md1', note: `${SENTINEL}medicine_log` }, '2026-03-01')],
    lab_result: [view('lab_result', 'l1', { name: `${SENTINEL}lab`, value: 9 }, '2026-03-01')],
    memory: [
      memory('m1', INCLUDED, { archived: false, useAsContext: true }),
      memory('m2', `${SENTINEL}archived_memory`, { archived: true, useAsContext: true }),
      memory('m3', `${SENTINEL}unincluded_memory`, { archived: false, useAsContext: false }),
    ],
  }
}

let created = 0
const fetchFake = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(requestUrl(input), 'http://localhost')
  const method = init?.method ?? 'GET'
  const body = typeof init?.body === 'string' ? init.body : ''
  calls.push({ method, path: url.pathname, body })
  if (url.pathname === '/api/me') return json(USER)
  // A leaky server: the status carries a key-like field the client must never surface.
  if (url.pathname === '/api/ai/status') return json({ chat: true, foodScan: false, transcribe: false, openaiApiKey: AI_KEY })
  if (method === 'POST' && url.pathname === '/api/ai/chat') return json({ reply: REPLY, provider: 'fake' })
  const [, type, id] = /^\/api\/records\/([a-z_]+)(?:\/([^/]+))?$/.exec(url.pathname) ?? []
  if (type === undefined) return json({ error: 'Unexpected' }, 404)
  if (method === 'GET') return json(store[type] ?? [])
  const parsed = JSON.parse(body || '{}') as { clientId?: string; date?: string | null; data: Record<string, unknown> }
  created += 1
  const saved = view(type, id ?? `new-${created}`, parsed.data, parsed.date ?? null, parsed.clientId ?? null)
  if (method === 'POST') (store[type] ??= []).push(saved)
  return json(saved)
})

// ---- Browser spies (mirrors the Phase 8 audit) -------------------------------------------------
const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug'] as const
let setItemSpy: MockInstance<Storage['setItem']>
let consoleSpies: MockInstance[] = []
let indexedDbSpy: { open: ReturnType<typeof vi.fn>; deleteDatabase: ReturnType<typeof vi.fn> }

const text = (value: unknown): string => {
  if (typeof value === 'string') return value
  if (value instanceof Error) return `${value.message}\n${value.stack ?? ''}`
  try { return JSON.stringify(value) ?? String(value) } catch { return String(value) }
}
const storageKeys = (s: Storage) => Array.from({ length: s.length }, (_, i) => s.key(i) ?? '').sort()
const logs = () => consoleSpies.flatMap((spy) => spy.mock.calls.map((args) => args.map(text).join(' '))).join('\n')

beforeEach(() => {
  calls = []
  created = 0
  store = seedStore()
  localStorage.clear()
  sessionStorage.clear()
  localStorage.setItem(TOKEN_KEY, SESSION_TOKEN)
  localStorage.setItem(USER_KEY, JSON.stringify(USER))
  vi.stubGlobal('fetch', fetchFake)
  setItemSpy = vi.spyOn(Storage.prototype, 'setItem')
  consoleSpies = CONSOLE_METHODS.map((name) => vi.spyOn(console, name))
  indexedDbSpy = { open: vi.fn(), deleteDatabase: vi.fn() }
  vi.stubGlobal('indexedDB', indexedDbSpy)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  fetchFake.mockClear()
})

function renderAt(route: string) {
  const mounted = render(
    <MemoryRouter initialEntries={[{ pathname: '/splash', state: { from: route } }]}>
      <AuthProvider>
        <ToastProvider>
          <BunnyBusProvider bus={createReactionBus()}>
            <App />
          </BunnyBusProvider>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Skip' }))
  return mounted
}

const chatCalls = () => calls.filter((c) => c.method === 'POST' && c.path === '/api/ai/chat')

/** One allow-listed Chat_Context: message, last turns, and the included memory only; nothing prohibited. */
function expectAllowListedChat(message: string): void {
  expect(chatCalls()).toHaveLength(1)
  const raw = chatCalls()[0].body
  const payload = JSON.parse(raw) as Record<string, unknown>
  expect(Object.keys(payload).sort()).toEqual(['history', 'memories', 'message'])
  expect(payload.message).toBe(message)
  expect(payload.memories).toEqual([INCLUDED])
  expect(Array.isArray(payload.history)).toBe(true)
  for (const turn of payload.history as Record<string, unknown>[]) expect(Object.keys(turn).sort()).toEqual(['role', 'text'])
  for (const forbidden of [SENTINEL, SESSION_TOKEN, AI_KEY, 'ana@example.com']) expect(raw).not.toContain(forbidden)
  expect(raw).not.toMatch(/password|token|authorization|apiKey/i)
  expect(calls.filter((c) => PROHIBITED_TYPES.test(c.path))).toEqual([])
}

/** Only the auth session keys exist; Phase 9 wrote no user text, AI key, or password; IndexedDB untouched. */
function expectNothingPersisted(secrets: readonly string[]): void {
  for (const [key, value] of setItemSpy.mock.calls) {
    expect(AUTH_KEYS).toContain(key)
    // The auth cache may only ever hold the server's own user object, never Phase 9 content.
    if (key === USER_KEY) expect(value).toBe(JSON.stringify(USER))
    else expect(value).not.toContain(SENTINEL)
    expect(`${key}=${value}`).not.toMatch(/password|openai|gemini|apiKey/i)
    for (const secret of [AI_KEY, INCLUDED, ...secrets]) expect(`${key}=${value}`).not.toContain(secret)
  }
  expect(storageKeys(localStorage)).toEqual(AUTH_KEYS)
  expect(storageKeys(sessionStorage)).toEqual([])
  expect(localStorage.getItem(TOKEN_KEY)).toBe(SESSION_TOKEN)
  // Phase 10 (offline queue, Requirement 12): OfflineProvider opens only its own `bloomly-offline` database.
  // Phase 9 features must still open no other database.
  expect(indexedDbSpy.open.mock.calls.filter(([name]) => name !== 'bloomly-offline')).toEqual([])
  expect(indexedDbSpy.deleteDatabase).not.toHaveBeenCalled()
  for (const secret of [AI_KEY, ...secrets]) expect(logs()).not.toContain(secret)
}

describe('Phase 9 Chat_Context and browser-persistence privacy audit', () => {
  it('Chat: the request carries only allow-listed fields and no prohibited data', async () => {
    renderAt('/buddy/chat')
    const composer = await screen.findByRole('textbox', { name: 'Message Bunny' })
    fireEvent.change(composer, { target: { value: 'How was my week?' } })
    fireEvent.keyDown(composer, { key: 'Enter' })
    expect(await within(screen.getByRole('region', { name: 'Messages' })).findByText(REPLY, undefined, { timeout: 20_000 })).toBeInTheDocument()
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === '/api/records/conversation')).toBe(true))

    expectAllowListedChat('How was my week?')
    expectNothingPersisted(['How was my week?', REPLY])
    // Load-induced timeout under the full suite: extra time only, assertions unchanged.
  }, 30_000)

  it('Voice Assistant: a typed send carries the same allow-listed context', async () => {
    renderAt('/buddy/voice-assistant')
    const draft = await screen.findByRole('textbox', { name: 'Your message' })
    fireEvent.change(draft, { target: { value: 'typed hello' } })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(await screen.findByText(REPLY)).toBeInTheDocument()

    expectAllowListedChat('typed hello')
    expectNothingPersisted(['typed hello', REPLY])
  })

  it('Remember This, Daily Check-in, and Weekly Planner persist nothing beyond the auth session', async () => {
    let mounted = renderAt('/buddy/remember-this')
    fireEvent.click(await screen.findByRole('button', { name: 'Add a memory' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('What should Bloomly remember?'), { target: { value: MEMORY_DRAFT } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save memory' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    mounted.unmount()

    mounted = renderAt('/buddy/daily-check-in')
    const form = await screen.findByRole('form', { name: DAILY_CHECK_IN_COPY.title })
    fireEvent.click(within(form).getByRole('radio', { name: 'Happy' }))
    fireEvent.change(within(form).getByRole('textbox', { name: 'Reflection (optional)' }), { target: { value: CHECK_IN_NOTE } })
    fireEvent.click(within(form).getByRole('button', { name: 'Save check-in' }))
    expect(await screen.findByText(DAILY_CHECK_IN_COPY.saved)).toBeInTheDocument()
    mounted.unmount()

    mounted = renderAt('/life/weekly-planner')
    await screen.findByText(PLANNER_PAGE_COPY.emptyWeek)
    fireEvent.change(screen.getByLabelText(PLANNER_FOCUS_LABEL), { target: { value: FOCUS } })
    fireEvent.click(screen.getByRole('button', { name: PLANNER_FOCUS_SAVE }))
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === '/api/records/planner_note')).toBe(true))
    mounted.unmount()

    // The pre-existing Unlock_Engine PATCHes its own day checkpoint; it must carry none of the Phase 9 text.
    const engine = calls.filter((c) => c.method === 'PATCH' && c.path === '/api/me/profile')
    for (const call of engine) for (const secret of [MEMORY_DRAFT, CHECK_IN_NOTE, FOCUS, SENTINEL]) expect(call.body).not.toContain(secret)
    const writes = calls.filter((c) => c.method !== 'GET' && !engine.includes(c)).map((c) => `${c.method} ${c.path}`)
    expect(writes).toEqual(['POST /api/records/memory', 'POST /api/records/wellness_log', 'POST /api/records/planner_note'])
    expectNothingPersisted([MEMORY_DRAFT, CHECK_IN_NOTE, FOCUS, `${SENTINEL}unincluded_memory`])
  })

  it('a key-like field in the AI status never reaches the UI, storage, console, or requests', async () => {
    renderAt('/buddy/chat')
    const composer = await screen.findByRole('textbox', { name: 'Message Bunny' })
    await waitFor(() => expect(calls.some((c) => c.path === '/api/ai/status')).toBe(true))
    fireEvent.change(composer, { target: { value: 'Hi' } })
    fireEvent.keyDown(composer, { key: 'Enter' })
    expect(await screen.findByText(REPLY)).toBeInTheDocument()

    expect(document.body.innerHTML).not.toContain(AI_KEY)
    expect(document.body.textContent ?? '').not.toMatch(/api.?key|openai|gemini|sk-/i)
    for (const call of calls) expect(`${call.path} ${call.body}`).not.toContain(AI_KEY)
    expectNothingPersisted([])
  })
})
