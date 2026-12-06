import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/ui/Toast'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { todayISO } from '../lib/dates'
import { VoiceDiary } from '../pages/VoiceDiary'
const TODAY = todayISO()
const SENTENCE = "Today I felt stressed, had a headache, and didn't sleep well."
const FILE_ID = '11111111-2222-3333-4444-555555555555'
interface Rec { id: string; type: string; clientId: string | null; date: string | null; data: Record<string, unknown>; createdAt: string; updatedAt: string }
interface Call { method: string; url: string; body: any }
type Seed = { type: string; date: string | null; data: Record<string, unknown> }
interface Opts {
  seed?: Seed[]
  status?: { foodScan: boolean; transcribe: boolean; chat: boolean }
  transcribe?: { status: number; body: unknown }
}
/** Stateful in-memory fake of the records, files and AI APIs. */
function fakeApi(opts: Opts = {}) {
  const calls: Call[] = []
  const flags = { failVoiceGet: false }
  const store: Rec[] = (opts.seed ?? []).map((r, i) => ({ ...r, id: `seed-${i}`, clientId: null, createdAt: '2025-01-01', updatedAt: '' }))
  let n = 0
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const isForm = init?.body instanceof FormData
    const body = init?.body && !isForm ? JSON.parse(String(init.body)) : isForm ? init!.body : null
    calls.push({ method, url, body })
    if (url.startsWith('/api/me')) return json({ id: '1', email: 'e@b.co', name: 'Elena Rose', profile: { onboardingCompleted: true } })
    if (url.startsWith('/api/ai/status')) return json(opts.status ?? { foodScan: false, transcribe: false, chat: false })
    if (url.startsWith('/api/ai/transcribe')) {
      const t = opts.transcribe ?? { status: 200, body: { text: 'I slept badly', provider: 'test' } }
      return json(t.body, t.status)
    }
    if (url.startsWith('/api/files')) {
      if (method === 'POST') return json({ id: FILE_ID, purpose: 'voice', contentType: 'audio/webm', sizeBytes: 3, originalName: 'x', createdAt: '' })
      if (method === 'DELETE') return new Response(null, { status: 204 })
      return new Response(new Blob(['abc'], { type: 'audio/webm' }), { status: 200 })
    }
    const m = /\/api\/records\/([a-z_]+)(?:\/([^?]+))?(?:\?(.*))?/.exec(url)
    if (!m) return json({ error: 'nope' }, 404)
    const [, type, id, qs] = m
    if (method === 'GET') {
      if (type === 'voice_entry' && flags.failVoiceGet) return json({ error: 'boom' }, 500)
      const q = new URLSearchParams(qs ?? '')
      const from = q.get('from') ?? '0000'
      const to = q.get('to') ?? '9999'
      return json(store.filter((r) => r.type === type && (!r.date || (r.date >= from && r.date <= to))))
    }
    if (method === 'DELETE') {
      store.splice(store.findIndex((r) => r.id === id), 1)
      return new Response(null, { status: 204 })
    }
    if (method === 'PUT') {
      const r = store.find((x) => x.id === id)!
      r.data = body.data
      r.date = body.date ?? r.date
      return json(r)
    }
    const rec: Rec = { id: `new-${++n}`, type, clientId: body.clientId ?? null, date: body.date ?? null, data: body.data, createdAt: '2025-06-01', updatedAt: '' }
    store.push(rec)
    return json(rec)
  })
  vi.stubGlobal('fetch', fn)
  return { calls, store, flags }
}
class FakeMediaRecorder {
  static isTypeSupported = () => true
  state: 'inactive' | 'recording' | 'paused' = 'inactive'
  mimeType: string
  ondataavailable: ((e: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  onerror: (() => void) | null = null
  constructor(
    public stream: unknown,
    opts?: { mimeType?: string },
  ) {
    this.mimeType = opts?.mimeType ?? 'audio/webm'
  }
  start() {
    this.state = 'recording'
  }
  pause() {
    this.state = 'paused'
  }
  resume() {
    this.state = 'recording'
  }
  stop() {
    this.state = 'inactive'
    this.ondataavailable?.({ data: new Blob(['abc'], { type: this.mimeType }) })
    this.onstop?.()
  }
}
class FakeSpeech {
  static instances: FakeSpeech[] = []
  lang = ''
  continuous = false
  interimResults = false
  onresult: ((e: unknown) => void) | null = null
  onerror: ((e: unknown) => void) | null = null
  onend: (() => void) | null = null
  constructor() {
    FakeSpeech.instances.push(this)
  }
  start() {}
  stop() {}
  abort() {}
}
const say = (text: string) =>
  FakeSpeech.instances[FakeSpeech.instances.length - 1].onresult?.({
    resultIndex: 0,
    results: [Object.assign([{ transcript: text }], { isFinal: true })],
  })
const w = window as unknown as Record<string, unknown>
function mount() {
  localStorage.setItem('bloomly.token', 't')
  localStorage.setItem('bloomly.user', JSON.stringify({ id: '1', email: 'e@b.co', name: 'Elena Rose', profile: { onboardingCompleted: true } }))
  const bus = createReactionBus()
  const react = vi.spyOn(bus, 'react')
  render(
    <MemoryRouter>
      <AuthProvider>
        <ToastProvider>
          <BunnyBusProvider bus={bus}>
            <VoiceDiary />
          </BunnyBusProvider>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
  return { react }
}
const writes = (calls: Call[], type: string, method?: string) => calls.filter((c) => c.method !== 'GET' && c.url.includes(`/records/${type}`) && (!method || c.method === method))
const fileCalls = (calls: Call[]) => calls.filter((c) => c.url.startsWith('/api/files'))
const index = (calls: Call[], pred: (c: Call) => boolean) => calls.findIndex(pred)
const recordLive = async (user: ReturnType<typeof userEvent.setup>) => {
  w.SpeechRecognition = FakeSpeech
  await user.click(await screen.findByRole('button', { name: 'Start recording' }))
  await screen.findByRole('button', { name: 'Stop recording' })
  say(SENTENCE)
  await screen.findByText(SENTENCE)
  await user.click(screen.getByRole('button', { name: 'Stop recording' }))
  await screen.findByRole('heading', { name: 'Check your entry' })
}
beforeEach(() => {
  FakeSpeech.instances = []
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }) },
    configurable: true,
    writable: true,
  })
  vi.stubGlobal('MediaRecorder', FakeMediaRecorder)
})
afterEach(() => {
  vi.unstubAllGlobals()
  delete (navigator as unknown as Record<string, unknown>).mediaDevices
  delete w.SpeechRecognition
  delete w.webkitSpeechRecognition
  localStorage.clear()
})
describe('Voice Diary page', () => {
  it('typed flow saves the entry, logs the mood only, and the bunny reacts', async () => {
    const { calls } = fakeApi()
    const { react } = mount()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Type instead' }))
    await user.type(await screen.findByLabelText('What you said'), SENTENCE)
    await user.click(screen.getByRole('button', { name: 'Suggest from my words' }))
    await user.click(screen.getByRole('button', { name: 'Save entry' }))
    await waitFor(() => expect(writes(calls, 'voice_entry', 'POST')).toHaveLength(1))
    expect(writes(calls, 'voice_entry', 'POST')[0].body.data).toMatchObject({ transcript: SENTENCE, moods: ['stressed'], symptoms: ['headache'], sleep: 'poor' })
    expect(writes(calls, 'voice_entry', 'POST')[0].body.data.time).toMatch(/^\d{2}:\d{2}$/)
    await waitFor(() => expect(writes(calls, 'mood_log', 'POST')).toHaveLength(1))
    expect(writes(calls, 'mood_log', 'POST')[0].body.data).toMatchObject({ mood: 'stressed', source: 'voice' })
    expect(fileCalls(calls)).toHaveLength(0)
    expect(writes(calls, 'cycle_log')).toHaveLength(0)
    const today = await screen.findByRole('region', { name: 'Today' })
    expect(within(today).getByText(SENTENCE)).toBeInTheDocument()
    expect(react.mock.calls.some((c) => c[0] === 'sad')).toBe(true)
    expect(await screen.findByText(/Entry saved\. Added to your mood log\./)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Start recording' })).toBeInTheDocument()
  })
  it('live captions prefill the review and no audio is kept by default', async () => {
    const { calls } = fakeApi()
    mount()
    const user = userEvent.setup()
    await recordLive(user)
    expect(screen.getByLabelText('What you said')).toHaveValue(SENTENCE)
    expect(screen.getByRole('button', { name: 'Stressed' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Headaches' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('radio', { name: 'Poor' })).toBeChecked()
    await user.click(screen.getByRole('button', { name: 'Save entry' }))
    await waitFor(() => expect(writes(calls, 'voice_entry', 'POST')).toHaveLength(1))
    expect(fileCalls(calls)).toHaveLength(0)
    expect(writes(calls, 'voice_entry', 'POST')[0].body.data.audioFileId).toBeUndefined()
  })
  it('keeping the audio uploads it before the entry and stores audioFileId', async () => {
    const { calls } = fakeApi()
    mount()
    const user = userEvent.setup()
    await recordLive(user)
    await user.click(screen.getByRole('switch', { name: 'Keep audio' }))
    await user.click(screen.getByRole('button', { name: 'Save entry' }))
    await waitFor(() => expect(writes(calls, 'voice_entry', 'POST')).toHaveLength(1))
    const up = index(calls, (c) => c.method === 'POST' && c.url === '/api/files')
    const post = index(calls, (c) => c.method === 'POST' && c.url.includes('/records/voice_entry'))
    expect(up).toBeGreaterThan(-1)
    expect(up).toBeLessThan(post)
    expect((calls[up].body as FormData).get('purpose')).toBe('voice')
    expect(calls[post].body.data.audioFileId).toBe(FILE_ID)
  })
  it('without live captions and with AI on, stopping sends the audio to /api/ai/transcribe', async () => {
    const { calls } = fakeApi({ status: { foodScan: false, transcribe: true, chat: false }, transcribe: { status: 200, body: { text: 'I slept badly last night', provider: 'test' } } })
    mount()
    const user = userEvent.setup()
    // Wait for the status call to land so the recorder knows AI is on.
    await waitFor(() => expect(calls.some((c) => c.url.startsWith('/api/ai/status'))).toBe(true))
    await new Promise((r) => setTimeout(r, 50))
    await user.click(await screen.findByRole('button', { name: 'Start recording' }))
    await user.click(await screen.findByRole('button', { name: 'Stop recording' }))
    await screen.findByRole('heading', { name: 'Check your entry' })
    expect(calls.filter((c) => c.method === 'POST' && c.url.startsWith('/api/ai/transcribe'))).toHaveLength(1)
    expect(screen.getByLabelText('What you said')).toHaveValue('I slept badly last night')
  })
  it('a 503 from transcribe opens the review empty with a typing notice', async () => {
    fakeApi({ status: { foodScan: false, transcribe: true, chat: false }, transcribe: { status: 503, body: { error: 'AI is off', code: 'ai_disabled' } } })
    mount()
    const user = userEvent.setup()
    await new Promise((r) => setTimeout(r, 50))
    await user.click(await screen.findByRole('button', { name: 'Start recording' }))
    await user.click(await screen.findByRole('button', { name: 'Stop recording' }))
    await screen.findByRole('heading', { name: 'Check your entry' })
    expect(screen.getByLabelText('What you said')).toHaveValue('')
    expect(screen.getByText('Transcription is off right now, so please type what you said.')).toBeInTheDocument()
  })
  it('adds symptoms to an existing cycle log day without losing its flow', async () => {
    const { calls } = fakeApi({ seed: [{ type: 'cycle_log', date: TODAY, data: { flow: 'medium', symptoms: ['cramps'] } }] })
    mount()
    const user = userEvent.setup()
    await recordLive(user)
    await user.click(screen.getByRole('checkbox', { name: 'Also add symptoms to my cycle log' }))
    await user.click(screen.getByRole('button', { name: 'Save entry' }))
    await waitFor(() => expect(writes(calls, 'cycle_log', 'PUT')).toHaveLength(1))
    expect(writes(calls, 'cycle_log', 'PUT')[0].body.data).toMatchObject({ flow: 'medium', symptoms: ['cramps', 'headache'] })
  })
  it('edits and deletes a seeded entry, removing its audio file', async () => {
    const { calls } = fakeApi({
      seed: [{ type: 'voice_entry', date: TODAY, data: { transcript: 'A quiet morning.', time: '08:30', audioFileId: FILE_ID } }],
    })
    mount()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Edit entry from Today 08:30' }))
    const box = screen.getByLabelText('What you said')
    await user.clear(box)
    await user.type(box, 'A calm morning.')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(writes(calls, 'voice_entry', 'PUT')).toHaveLength(1))
    expect(writes(calls, 'voice_entry', 'PUT')[0].body.data).toMatchObject({ transcript: 'A calm morning.', edited: true, audioFileId: FILE_ID })
    await user.click(await screen.findByRole('button', { name: 'Delete entry from Today 08:30' }))
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))
    await waitFor(() => expect(writes(calls, 'voice_entry', 'DELETE')).toHaveLength(1))
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.url === `/api/files/${FILE_ID}`)).toBe(true))
    const del = index(calls, (c) => c.method === 'DELETE' && c.url.includes('/records/voice_entry'))
    const file = index(calls, (c) => c.method === 'DELETE' && c.url.startsWith('/api/files/'))
    expect(del).toBeLessThan(file)
  })
  it('shows an error state when the diary fails to load, and Try again recovers', async () => {
    const { flags } = fakeApi({ seed: [{ type: 'voice_entry', date: TODAY, data: { transcript: 'Back again.', time: '09:00' } }] })
    flags.failVoiceGet = true
    mount()
    const user = userEvent.setup()
    expect(await screen.findByText('We could not load your voice diary.')).toBeInTheDocument()
    flags.failVoiceGet = false
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Back again.')).toBeInTheDocument()
    expect(screen.queryByText('We could not load your voice diary.')).not.toBeInTheDocument()
  })
})
