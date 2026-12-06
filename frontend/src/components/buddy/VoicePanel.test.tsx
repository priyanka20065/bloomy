import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VOICE_ERROR_BLOCKED, VOICE_LISTENING, VOICE_UNSUPPORTED } from '../../lib/companionCopy'
import { mockMatchMedia } from '../../test/media'
import { VoicePanel } from './VoicePanel'

interface FakeTranscriber {
  lang: string
  heard: string
  onText?: (text: string) => void
  onError?: (code: string) => void
  start: () => boolean
  stop: () => string
  dispose: () => void
}
const fake = vi.hoisted(() => ({ supported: true, made: [] as FakeTranscriber[] }))

vi.mock('../../lib/speech', () => ({
  supportsLiveTranscription: () => fake.supported,
  createLiveTranscriber: (lang: string, onText?: (t: string) => void, onError?: (c: string) => void) => {
    const t: FakeTranscriber = {
      lang,
      heard: '',
      onText,
      onError,
      start: vi.fn(() => true),
      stop: vi.fn(() => t.heard),
      dispose: vi.fn(),
    }
    fake.made.push(t)
    return { ...t, pause: vi.fn(), resume: vi.fn(), text: () => t.heard, start: t.start, stop: t.stop, dispose: t.dispose }
  },
}))

const getUserMedia = vi.fn()
const MediaRecorderSpy = vi.fn()
beforeEach(() => {
  fake.supported = true
  fake.made = []
  getUserMedia.mockClear()
  MediaRecorderSpy.mockClear()
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } })
  vi.stubGlobal('MediaRecorder', MediaRecorderSpy)
})
afterEach(() => {
  vi.unstubAllGlobals()
  delete (navigator as { mediaDevices?: unknown }).mediaDevices
})

const setup = (onConfirm = vi.fn(async (_text: string) => true)) => {
  const view = render(<VoicePanel onConfirm={onConfirm} />)
  return { onConfirm, view, user: userEvent.setup() }
}
const say = (text: string) =>
  act(() => {
    const t = fake.made[fake.made.length - 1]
    t.heard = text
    t.onText?.(text)
  })
const draft = () => screen.getByRole('textbox', { name: 'Your message' }) as HTMLTextAreaElement
const noAudioCapture = () => {
  expect(getUserMedia).not.toHaveBeenCalled()
  expect(MediaRecorderSpy).not.toHaveBeenCalled()
}

describe('VoicePanel', () => {
  it('starts listening only after the mic is pressed and shows live captions', async () => {
    const { user } = setup()
    expect(fake.made).toHaveLength(0)
    noAudioCapture()
    const mic = screen.getByRole('button', { name: 'Start voice input' })
    expect(mic).toHaveAttribute('aria-pressed', 'false')

    await user.click(mic)
    expect(fake.made).toHaveLength(1)
    expect(fake.made[0].lang).toBe('en-IN')
    expect(screen.getByRole('button', { name: 'Stop voice input' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('status')).toHaveTextContent(VOICE_LISTENING)

    say('hello bunny')
    expect(within(screen.getByRole('region', { name: 'Live captions' })).getByText('hello bunny')).toBeInTheDocument()
    expect(draft().value).toBe('hello bunny')
    noAudioCapture()
  })

  it('sends only the reviewed text on an explicit Send', async () => {
    const { user, onConfirm } = setup()
    await user.click(screen.getByRole('button', { name: 'Start voice input' }))
    say('hello bunny')
    expect(onConfirm).not.toHaveBeenCalled()
    await user.type(draft(), ' today ')
    // Editing the draft ends listening so the edit is never overwritten by later captions.
    expect(fake.made[0].dispose).toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Send' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onConfirm).toHaveBeenCalledWith('hello bunny today')
    expect(draft().value).toBe('')
    expect(screen.getByRole('button', { name: 'Start voice input' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('releases the transcriber on unmount', async () => {
    const { user, view } = setup()
    await user.click(screen.getByRole('button', { name: 'Start voice input' }))
    view.unmount()
    expect(fake.made[0].dispose).toHaveBeenCalled()
  })

  it('shows the plain statement and a working typed fallback when voice is unsupported', async () => {
    fake.supported = false
    const { user, onConfirm } = setup()
    expect(screen.getByText(VOICE_UNSUPPORTED)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Start voice input' })).not.toBeInTheDocument()
    expect(draft()).toHaveAccessibleDescription(expect.stringContaining(VOICE_UNSUPPORTED))
    await user.type(draft(), 'typed hello')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    expect(onConfirm).toHaveBeenCalledWith('typed hello')
    expect(fake.made).toHaveLength(0)
    noAudioCapture()
  })

  it('shows a quiet error on a mic error and keeps typing available', async () => {
    const { user, onConfirm } = setup()
    await user.click(screen.getByRole('button', { name: 'Start voice input' }))
    say('half a')
    act(() => fake.made[0].onError?.('not-allowed'))
    expect(screen.getByText(VOICE_ERROR_BLOCKED)).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(fake.made[0].dispose).toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Start voice input' })).toHaveAttribute('aria-pressed', 'false')
    await user.type(draft(), ' thought')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    expect(onConfirm).toHaveBeenCalledWith('half a thought')
  })

  it('uses a static listening indicator under reduced motion', async () => {
    const media = mockMatchMedia(true)
    try {
      const { user, view } = setup()
      await user.click(screen.getByRole('button', { name: 'Start voice input' }))
      const dot = view.container.querySelector('[data-voice-indicator="listening"]')
      expect(dot).not.toBeNull()
      const classes = (dot?.getAttribute('class') ?? '').split(/\s+/)
      expect(classes).toContain('motion-safe:animate-pulse')
      expect(classes).not.toContain('animate-pulse')
      expect(screen.getByRole('status')).toHaveTextContent(VOICE_LISTENING)
    } finally {
      media.restore()
    }
  })
})
