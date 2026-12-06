/** /buddy/chat page composition: loading, empty, unavailable, populated, send error, and load error states. */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { ToastProvider } from '../components/ui/Toast'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { EMPTY_CHAT_TEXT, LOADING_CHATS, PENDING_TEXT, UNAVAILABLE_TITLE } from '../lib/companionCopy'
import { CHAT_ERRORS } from '../lib/hooks/useChat'

const user: User = { id: 'u1', email: 'a@b.c', name: 'Ana', profile: { onboardingCompleted: true } }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const REPLY = 'Hello from Bunny'

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

type Handler = (init?: RequestInit) => Response | Promise<Response>
interface Call {
  key: string
  body: unknown
}

let routes: Record<string, Handler> = {}
let calls: Call[] = []

const fetchFake = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = requestUrl(input)
  if (url.startsWith('/api/me')) return json(user)
  const key = `${init?.method ?? 'GET'} ${url.split('?')[0]}`
  calls.push({ key, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined })
  const handler = routes[key]
  return handler ? handler(init) : json([])
})

const callsTo = (key: string) => calls.filter((c) => c.key === key)

function gate() {
  let open!: () => void
  const opened = new Promise<void>((resolve) => (open = resolve))
  return { opened, open }
}

/** Echoes a created conversation back as a RecordView, as the Record API does. */
const createConversation: Handler = (init) => {
  const body = JSON.parse(String(init?.body)) as { clientId: string; data: unknown }
  const now = new Date().toISOString()
  return json({ id: 'c1', type: 'conversation', clientId: body.clientId, date: null, data: body.data, createdAt: now, updatedAt: now })
}

function defaultRoutes(chat: boolean): Record<string, Handler> {
  return {
    'GET /api/ai/status': () => json({ foodScan: false, transcribe: false, chat }),
    'GET /api/records/conversation': () => json([]),
    'GET /api/records/memory': () => json([]),
    'POST /api/ai/chat': () => json({ reply: REPLY, provider: 'fake' }),
    'POST /api/records/conversation': createConversation,
  }
}

function renderChat() {
  localStorage.setItem(TOKEN_KEY, 'test-token')
  localStorage.setItem(USER_KEY, JSON.stringify(user))
  render(
    <MemoryRouter initialEntries={[{ pathname: '/splash', state: { from: '/buddy/chat' } }]}>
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
}

const composer = () => screen.getByRole('textbox', { name: 'Message Bunny' })
const messagesRegion = () => screen.getByRole('region', { name: 'Messages' })

function typeAndEnter(text: string) {
  fireEvent.change(composer(), { target: { value: text } })
  fireEvent.keyDown(composer(), { key: 'Enter' })
}

describe('Chat page', () => {
  beforeEach(() => {
    routes = defaultRoutes(true)
    calls = []
    vi.stubGlobal('fetch', fetchFake)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    fetchFake.mockClear()
  })

  // Requirement 16.1: a distinct loading state, then a friendly empty state with no assistant bubble.
  it('shows loading, then the empty state', async () => {
    const list = gate()
    routes['GET /api/records/conversation'] = async () => {
      await list.opened
      return json([])
    }
    renderChat()

    expect(await screen.findByText(LOADING_CHATS)).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Chat' })).toBeInTheDocument()
    list.open()

    expect(await screen.findByText(EMPTY_CHAT_TEXT)).toBeInTheDocument()
    expect(screen.queryByText(LOADING_CHATS)).not.toBeInTheDocument()
    expect(within(messagesRegion()).queryAllByRole('listitem')).toHaveLength(0)
  })

  // Requirements 4.5, 4.6: unavailable shows the state, sends nothing, and invents no reply.
  it('shows the unavailable state and sends nothing when chat is off', async () => {
    routes = defaultRoutes(false)
    renderChat()

    expect(await screen.findByRole('heading', { name: UNAVAILABLE_TITLE })).toBeInTheDocument()
    typeAndEnter('Are you there?')
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))

    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(callsTo('POST /api/ai/chat')).toHaveLength(0)
    expect(callsTo('POST /api/records/conversation')).toHaveLength(0)
    expect(within(messagesRegion()).queryAllByRole('listitem')).toHaveLength(0)
    expect(screen.queryByText(PENDING_TEXT)).not.toBeInTheDocument()
    expect(composer()).toHaveValue('Are you there?')
  })

  // Requirements 4.1, 4.2, 4.4: the user message shows while pending, then the reply, and the conversation is saved.
  it('sends a message, shows the reply, and persists the conversation', async () => {
    const reply = gate()
    routes['POST /api/ai/chat'] = async () => {
      await reply.opened
      return json({ reply: REPLY, provider: 'fake' })
    }
    renderChat()
    await screen.findByText(EMPTY_CHAT_TEXT)

    typeAndEnter('Hi Bunny')
    expect(await within(messagesRegion()).findByText('Hi Bunny')).toBeInTheDocument()
    expect(within(messagesRegion()).getByText(PENDING_TEXT)).toBeInTheDocument()
    reply.open()

    expect(await within(messagesRegion()).findByText(REPLY)).toBeInTheDocument()
    await waitFor(() => expect(callsTo('POST /api/records/conversation')).toHaveLength(1))
    const saved = callsTo('POST /api/records/conversation')[0].body as { data: { messages: { role: string; text: string }[] } }
    expect(saved.data.messages.map((m) => [m.role, m.text])).toEqual([
      ['user', 'Hi Bunny'],
      ['assistant', REPLY],
    ])
    expect(callsTo('POST /api/ai/chat')).toHaveLength(1)
    await waitFor(() => expect(composer()).toHaveValue(''))
  })

  // Requirements 4.7, 16.1: an AI failure keeps the message, shows the error, and Try again re-sends.
  it('shows the send error and retries with Try again', async () => {
    let attempts = 0
    routes['POST /api/ai/chat'] = () => {
      attempts += 1
      return attempts === 1
        ? json({ error: 'The assistant failed', code: 'ai_failed' }, 502)
        : json({ reply: REPLY, provider: 'fake' })
    }
    renderChat()
    await screen.findByText(EMPTY_CHAT_TEXT)

    typeAndEnter('Hello?')
    expect((await screen.findAllByText(CHAT_ERRORS.failed)).length).toBeGreaterThan(0)
    expect(within(messagesRegion()).getByText('Hello?')).toBeInTheDocument()
    expect(within(messagesRegion()).queryByText(REPLY)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await within(messagesRegion()).findByText(REPLY)).toBeInTheDocument()
    expect(callsTo('POST /api/ai/chat')).toHaveLength(2)
    await waitFor(() => expect(screen.queryByText(CHAT_ERRORS.failed)).not.toBeInTheDocument())
    await waitFor(() => expect(callsTo('POST /api/records/conversation')).toHaveLength(1))
  })

  // Requirements 16.1, 16.9: a failed conversation list shows the load error, and Try again reloads it.
  it('shows the load error and reloads with Try again', async () => {
    let lists = 0
    routes['GET /api/records/conversation'] = () => {
      lists += 1
      return lists === 1 ? json({ error: 'Server error' }, 500) : json([])
    }
    renderChat()

    const alert = await screen.findByRole('alert')
    expect(within(alert).getByText(CHAT_ERRORS.load)).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Message Bunny' })).not.toBeInTheDocument()

    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText(EMPTY_CHAT_TEXT)).toBeInTheDocument()
    expect(screen.queryByText(CHAT_ERRORS.load)).not.toBeInTheDocument()
    expect(callsTo('GET /api/records/conversation')).toHaveLength(2)
  })
})
