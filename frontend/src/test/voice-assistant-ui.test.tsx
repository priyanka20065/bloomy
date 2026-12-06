/** /buddy/voice-assistant page: captions vs typed fallback, mic on action only, no audio capture, unavailable, reduced motion. */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { ToastProvider } from '../components/ui/Toast'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import {
  CHAT_CONTEXT_NOTICE,
  CHAT_CONTEXT_NOTICE_TITLE,
  SAFETY_NOTICE,
  UNAVAILABLE_TITLE,
  VOICE_LISTENING,
  VOICE_UNSUPPORTED,
} from '../lib/companionCopy'
import { mockMatchMedia } from './media'

interface FakeTranscriber {
  lang: string
  heard: string
  onText?: (text: string) => void
}
const fake = vi.hoisted(() => ({ supported: true, made: [] as FakeTranscriber[], recorders: 0 }))

vi.mock('../lib/speech', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/speech')>()),
  supportsLiveTranscription: () => fake.supported,
  createRecorder: () => {
    fake.recorders += 1
    throw new Error('the Voice Assistant must not record audio')
  },
  createLiveTranscriber: (lang: string, onText?: (t: string) => void) => {
    const t: FakeTranscriber = { lang, heard: '', onText }
    fake.made.push(t)
    return { start: () => true, stop: () => t.heard, text: () => t.heard, pause: vi.fn(), resume: vi.fn(), dispose: vi.fn() }
  },
}))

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

function renderVoice() {
  localStorage.setItem(TOKEN_KEY, 'test-token')
  localStorage.setItem(USER_KEY, JSON.stringify(user))
  const view = render(
    <MemoryRouter initialEntries={[{ pathname: '/splash', state: { from: '/buddy/voice-assistant' } }]}>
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
  return view
}

const draft = () => screen.getByRole('textbox', { name: 'Your message' }) as HTMLTextAreaElement
const sendButton = () => screen.getByRole('button', { name: 'Send' })
const say = (text: string) =>
  act(() => {
    const t = fake.made[fake.made.length - 1]
    t.heard = text
    t.onText?.(text)
  })

const getUserMedia = vi.fn()
const MediaRecorderSpy = vi.fn()
const noAudioCapture = () => {
  expect(getUserMedia).not.toHaveBeenCalled()
  expect(MediaRecorderSpy).not.toHaveBeenCalled()
  expect(fake.recorders).toBe(0)
}

describe('Voice Assistant page', () => {
  beforeEach(() => {
    routes = defaultRoutes(true)
    calls = []
    fake.supported = true
    fake.made = []
    fake.recorders = 0
    getUserMedia.mockClear()
    MediaRecorderSpy.mockClear()
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } })
    vi.stubGlobal('MediaRecorder', MediaRecorderSpy)
    vi.stubGlobal('fetch', fetchFake)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    delete (navigator as { mediaDevices?: unknown }).mediaDevices
    fetchFake.mockClear()
  })

  // Requirements 5.2, 5.3, 5.8, 13.3: the mic starts only on press; captions fill the reviewable draft.
  it('shows the safety notice and starts listening only after the mic is pressed', async () => {
    renderVoice()
    expect(await screen.findByRole('heading', { level: 2, name: 'Voice Assistant' })).toBeInTheDocument()
    expect(screen.getByText(SAFETY_NOTICE)).toBeInTheDocument()
    expect(screen.getByRole('complementary', { name: CHAT_CONTEXT_NOTICE_TITLE })).toHaveTextContent(CHAT_CONTEXT_NOTICE)
    expect(screen.queryByText(VOICE_UNSUPPORTED)).not.toBeInTheDocument()
    expect(fake.made).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: 'Start voice input' }))
    expect(fake.made).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Stop voice input' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText(VOICE_LISTENING)).toBeInTheDocument()

    say('hello bunny')
    expect(within(screen.getByRole('region', { name: 'Live captions' })).getByText('hello bunny')).toBeInTheDocument()
    expect(draft()).toHaveValue('hello bunny')
    expect(callsTo('POST /api/ai/chat')).toHaveLength(0)
    noAudioCapture()
  })

  // Requirements 5.3, 5.5: Send posts exactly one Chat_API request with the reviewed text and shows the reply.
  it('sends the reviewed dictation once and shows the reply', async () => {
    renderVoice()
    fireEvent.click(await screen.findByRole('button', { name: 'Start voice input' }))
    say('hello bunny')
    fireEvent.change(draft(), { target: { value: 'hello bunny today' } })
    await waitFor(() => expect(sendButton()).toBeEnabled())
    fireEvent.click(sendButton())

    const exchange = await screen.findByRole('region', { name: 'Latest exchange' })
    expect(await within(exchange).findByText(REPLY)).toBeInTheDocument()
    expect(within(exchange).getByText('hello bunny today')).toBeInTheDocument()
    const chats = callsTo('POST /api/ai/chat')
    expect(chats).toHaveLength(1)
    expect((chats[0].body as { message: string }).message).toBe('hello bunny today')
    await waitFor(() => expect(draft()).toHaveValue(''))
    noAudioCapture()
  })

  // Requirements 5.4, 5.5, 18.10: unsupported speech states it plainly; typing sends through the same path.
  it('shows the statement and a typed fallback when speech is unsupported', async () => {
    fake.supported = false
    renderVoice()
    expect(await screen.findByText(VOICE_UNSUPPORTED)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Start voice input' })).not.toBeInTheDocument()
    expect(draft()).toHaveAccessibleDescription(expect.stringContaining(VOICE_UNSUPPORTED))

    fireEvent.change(draft(), { target: { value: 'typed hello' } })
    await waitFor(() => expect(sendButton()).toBeEnabled())
    fireEvent.click(sendButton())

    expect(await screen.findByText(REPLY)).toBeInTheDocument()
    const chats = callsTo('POST /api/ai/chat')
    expect(chats).toHaveLength(1)
    expect((chats[0].body as { message: string }).message).toBe('typed hello')
    expect(fake.made).toHaveLength(0)
    noAudioCapture()
  })

  // Requirements 5.8, 5.9: no file input and no file upload, even after dictating and sending.
  it('never uploads audio or files', async () => {
    const view = renderVoice()
    fireEvent.click(await screen.findByRole('button', { name: 'Start voice input' }))
    say('a quick note')
    await waitFor(() => expect(sendButton()).toBeEnabled())
    fireEvent.click(sendButton())
    expect(await screen.findByText(REPLY)).toBeInTheDocument()

    expect(view.container.querySelector('input[type="file"]')).toBeNull()
    expect(calls.filter((c) => c.key.includes('/api/files'))).toHaveLength(0)
    noAudioCapture()
  })

  // Requirement 5.6: chat off shows Assistant_Unavailable_State, sends nothing, and keeps the typed text.
  it('shows the unavailable state and sends nothing when chat is off', async () => {
    routes = defaultRoutes(false)
    renderVoice()
    expect(await screen.findByRole('heading', { name: UNAVAILABLE_TITLE })).toBeInTheDocument()

    fireEvent.change(draft(), { target: { value: 'Are you there?' } })
    expect(sendButton()).toBeDisabled()
    fireEvent.submit(draft().closest('form') as HTMLFormElement)

    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(callsTo('POST /api/ai/chat')).toHaveLength(0)
    expect(callsTo('POST /api/records/conversation')).toHaveLength(0)
    expect(screen.queryByRole('region', { name: 'Latest exchange' })).not.toBeInTheDocument()
    expect(draft()).toHaveValue('Are you there?')
  })

  // Requirement 5.10: under Reduced_Motion the listening indicator animates only behind motion-safe.
  it('uses a static listening indicator under reduced motion', async () => {
    const media = mockMatchMedia(true)
    try {
      const view = renderVoice()
      fireEvent.click(await screen.findByRole('button', { name: 'Start voice input' }))
      const dot = view.container.querySelector('[data-voice-indicator="listening"]')
      expect(dot).not.toBeNull()
      const animated = (dot?.getAttribute('class') ?? '').split(/\s+/).filter((c) => c.includes('animate-'))
      expect(animated.length).toBeGreaterThan(0)
      expect(animated.every((c) => c.startsWith('motion-safe:'))).toBe(true)
      expect(screen.getByText(VOICE_LISTENING)).toBeInTheDocument()
    } finally {
      media.restore()
    }
  })
})
