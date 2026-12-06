import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { ToastProvider } from '../components/ui/Toast'
import { VoiceRecorder, type CapturedVoice } from '../components/voice/VoiceRecorder'
import { BunnyBusProvider, createReactionBus, type ReactionBus } from '../lib/bunny/reactionBus'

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
const setMediaDevices = (value: unknown) =>
  Object.defineProperty(navigator, 'mediaDevices', { value, configurable: true, writable: true })

const SENTENCE = "Today I felt stressed, had a headache, and didn't sleep well."

let bus: ReactionBus
let onCaptured: Mock<(c: CapturedVoice) => void>
let fetchMock: ReturnType<typeof vi.fn>
let getUserMedia: ReturnType<typeof vi.fn>

const reply = (status: number, body: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => JSON.stringify(body),
})

function setup(aiTranscribe: boolean, disabled = false) {
  return render(
    <ToastProvider>
      <BunnyBusProvider bus={bus}>
        <VoiceRecorder aiTranscribe={aiTranscribe} onCaptured={onCaptured} disabled={disabled} />
      </BunnyBusProvider>
    </ToastProvider>,
  )
}
const captured = () => onCaptured.mock.calls[0][0]
const record = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: 'Start recording' }))
  await screen.findByRole('button', { name: 'Stop recording' })
}

describe('VoiceRecorder', () => {
  beforeEach(() => {
    bus = createReactionBus()
    onCaptured = vi.fn<(c: CapturedVoice) => void>()
    fetchMock = vi.fn()
    getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] })
    FakeSpeech.instances = []
    setMediaDevices({ getUserMedia })
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder)
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    delete (navigator as unknown as Record<string, unknown>).mediaDevices
    delete w.SpeechRecognition
    delete w.webkitSpeechRecognition
    bus.reset()
  })

  it('holds the bunny as thinking while recording and releases it on stop', async () => {
    const user = userEvent.setup()
    setup(false)
    await record(user)
    expect(bus.getSnapshot().state).toBe('thinking')
    expect(bus.getSnapshot().line).toBe("I'm listening.")
    await user.click(screen.getByRole('button', { name: 'Stop recording' }))
    await waitFor(() => expect(onCaptured).toHaveBeenCalled())
    expect(bus.getSnapshot().state).not.toBe('thinking')
  })

  it('uses live captions as the transcript', async () => {
    w.SpeechRecognition = FakeSpeech
    const user = userEvent.setup()
    setup(true)
    await record(user)
    expect(screen.getByText('Live captions')).toBeInTheDocument()
    expect(screen.getByText('Listening…')).toBeInTheDocument()
    say(SENTENCE)
    expect(await screen.findByText(SENTENCE)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Stop recording' }))
    await waitFor(() => expect(onCaptured).toHaveBeenCalledTimes(1))
    const c = captured()
    expect(c.source).toBe('live')
    expect(c.transcript).toBe(SENTENCE)
    expect(c.notice).toBeNull()
    expect(c.audio?.blob).toBeInstanceOf(Blob)
    expect(c.audio?.mimeType).toBeTruthy()
  })

  it('keeps recording when live captions fail', async () => {
    w.SpeechRecognition = FakeSpeech
    const user = userEvent.setup()
    setup(false)
    await record(user)
    FakeSpeech.instances[0].onerror?.({ error: 'network' })
    expect(await screen.findByText('Live captions stopped.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Stop recording' })).toBeInTheDocument()
  })

  it('sends the recording to the AI when there are no live captions', async () => {
    fetchMock.mockResolvedValue(reply(200, { text: 'I slept badly', provider: 'x' }))
    const user = userEvent.setup()
    setup(true)
    await record(user)
    await user.click(screen.getByRole('button', { name: 'Stop recording' }))
    await waitFor(() => expect(onCaptured).toHaveBeenCalled())
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/ai/transcribe')
    expect(init.method).toBe('POST')
    const form = init.body as FormData
    expect((form.get('audio') as File).name).toBe('voice.webm')
    expect(form.get('language')).toBe('en-IN')
    expect(captured()).toMatchObject({ source: 'ai', transcript: 'I slept badly', notice: null })
  })

  it('falls back to typing when the AI hears nothing', async () => {
    fetchMock.mockResolvedValue(reply(200, { text: '  ', provider: 'x' }))
    const user = userEvent.setup()
    setup(true)
    await record(user)
    await user.click(screen.getByRole('button', { name: 'Stop recording' }))
    await waitFor(() => expect(onCaptured).toHaveBeenCalled())
    expect(captured()).toMatchObject({
      source: 'typed',
      transcript: '',
      notice: 'We could not hear any words. Please type what you said.',
    })
  })

  it.each([
    [503, { error: 'AI is off', code: 'ai_disabled' }, 'Transcription is off right now, so please type what you said.'],
    [429, { error: 'Slow down', code: 'rate_limited' }, 'You have reached the transcription limit for now. Please type what you said.'],
    [502, { error: 'Bad', code: 'ai_failed' }, 'We could not turn this recording into text. Please type what you said.'],
  ])('falls back to typing on AI error %i', async (status, body, notice) => {
    fetchMock.mockResolvedValue(reply(status, body))
    const user = userEvent.setup()
    setup(true)
    await record(user)
    await user.click(screen.getByRole('button', { name: 'Stop recording' }))
    await waitFor(() => expect(onCaptured).toHaveBeenCalled())
    const c = captured()
    expect(c).toMatchObject({ source: 'typed', transcript: '', notice })
    expect(c.audio).not.toBeNull()
  })

  it('asks the user to type when nothing can transcribe', async () => {
    const user = userEvent.setup()
    setup(false)
    await record(user)
    await user.click(screen.getByRole('button', { name: 'Stop recording' }))
    await waitFor(() => expect(onCaptured).toHaveBeenCalled())
    expect(captured()).toMatchObject({
      source: 'typed',
      transcript: '',
      notice: 'Your browser cannot turn speech into text here. Please type what you said.',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('shows an alert when the microphone is blocked, and Type instead still works', async () => {
    getUserMedia.mockRejectedValue(Object.assign(new Error('denied'), { name: 'NotAllowedError' }))
    const user = userEvent.setup()
    setup(true)
    await user.click(screen.getByRole('button', { name: 'Start recording' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Microphone access was blocked. You can allow it in your browser settings, or type your entry instead.',
    )
    expect(bus.getSnapshot().state).not.toBe('thinking')
    await user.click(screen.getByRole('button', { name: 'Type instead' }))
    expect(onCaptured).toHaveBeenCalledWith({
      transcript: '',
      durationSec: 0,
      language: 'en-IN',
      audio: null,
      source: 'typed',
      notice: null,
    })
  })

  it('shows the unsupported message without MediaRecorder', async () => {
    delete (navigator as unknown as Record<string, unknown>).mediaDevices
    const user = userEvent.setup()
    setup(true)
    await user.click(screen.getByRole('button', { name: 'Start recording' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Recording is not supported in this browser.')
  })

  it('switches between Pause and Resume', async () => {
    const user = userEvent.setup()
    setup(false)
    await record(user)
    await user.click(screen.getByRole('button', { name: 'Pause' }))
    expect(screen.getByRole('button', { name: 'Resume' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Resume' }))
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument()
  })

  it('discards the recording on Cancel and releases the bunny', async () => {
    const user = userEvent.setup()
    setup(true)
    await record(user)
    expect(bus.getSnapshot().state).toBe('thinking')
    await user.click(screen.getByRole('button', { name: 'Cancel recording' }))
    expect(onCaptured).not.toHaveBeenCalled()
    expect(bus.getSnapshot().state).not.toBe('thinking')
    expect(screen.getByRole('button', { name: 'Start recording' })).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('releases the bunny on unmount', async () => {
    const user = userEvent.setup()
    const { unmount } = setup(false)
    await record(user)
    unmount()
    expect(bus.getSnapshot().state).not.toBe('thinking')
  })

  it('passes the chosen language to the transcriber and the AI form', async () => {
    w.SpeechRecognition = FakeSpeech
    fetchMock.mockResolvedValue(reply(200, { text: 'namaste', provider: 'x' }))
    const user = userEvent.setup()
    setup(true)
    await user.selectOptions(screen.getByLabelText('Language'), 'hi-IN')
    await record(user)
    expect(screen.getByLabelText('Language')).toBeDisabled()
    expect(FakeSpeech.instances[0].lang).toBe('hi-IN')
    await user.click(screen.getByRole('button', { name: 'Stop recording' }))
    await waitFor(() => expect(onCaptured).toHaveBeenCalled())
    expect((fetchMock.mock.calls[0][1].body as FormData).get('language')).toBe('hi-IN')
    expect(captured()).toMatchObject({ language: 'hi-IN', source: 'ai' })
  })

  it('disables Start and Type instead when disabled', () => {
    setup(true, true)
    expect(screen.getByRole('button', { name: 'Start recording' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Type instead' })).toBeDisabled()
    expect(screen.getByText('Your recording stays on this device unless you choose to keep it.')).toBeInTheDocument()
  })
})
