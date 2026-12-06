import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fc from 'fast-check'
import { MOOD_IDS } from '../lib/mood'
import { SYMPTOM_IDS } from '../lib/period'
import {
  SLEEP_IDS,
  buildVoiceEntry,
  fmtDuration,
  hhmm,
  interpretTranscript,
  searchVoiceEntries,
} from '../lib/voice'
import { createLiveTranscriber, createRecorder, extensionFor, pickMimeType, supportsLiveTranscription, supportsRecording } from '../lib/speech'
import { filesApi } from '../lib/filesApi'
import { ApiError } from '../lib/api'

const UUID = '123e4567-e89b-12d3-a456-426614174000'
const TAG_RE = /^[a-z][a-z0-9_-]{0,29}$/
const LANG_RE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/

describe('interpretTranscript', () => {
  it('reads the required example', () => {
    const r = interpretTranscript("Today I felt stressed, had a headache, and didn't sleep well.")
    expect(r.moods).toEqual(['stressed'])
    expect(r.symptoms).toEqual(['headache'])
    expect(r.sleep).toBe('poor')
  })

  it('respects negation', () => {
    expect(interpretTranscript('I am not stressed').moods).not.toContain('stressed')
    expect(interpretTranscript('no headache today').symptoms).not.toContain('headache')
    expect(interpretTranscript("I wasn't anxious, just tired").moods).toEqual(['tired'])
    expect(interpretTranscript('I wasn\u2019t anxious, just tired').moods).toEqual(['tired'])
  })

  it('treats "couldn\'t sleep" as insomnia and poor sleep', () => {
    const r = interpretTranscript("I couldn't sleep")
    expect(r.symptoms).toContain('insomnia')
    expect(r.sleep).toBe('poor')
  })

  it('reads sleep quality', () => {
    expect(interpretTranscript('slept really well').sleep).toBe('good')
    const ok = interpretTranscript('slept okay')
    expect(ok.sleep).toBe('okay')
    expect(ok.moods).not.toContain('okay')
  })

  it('understands simple Hinglish', () => {
    const a = interpretTranscript('aaj bahut thakan hai aur sar dard')
    expect(a.moods).toContain('tired')
    expect(a.symptoms).toContain('headache')
    expect(interpretTranscript('khush hoon').moods).toEqual(['happy'])
    const n = interpretTranscript('neend nahi aayi')
    expect(n.sleep).toBe('poor')
    expect(n.symptoms).toContain('insomnia')
  })

  it('orders by first mention and caps moods at 5', () => {
    expect(interpretTranscript('I was tired, then happy, then sad').moods).toEqual(['tired', 'happy', 'sad'])
    const many = interpretTranscript('happy excited calm okay sad anxious stressed irritated tired')
    expect(many.moods).toHaveLength(5)
    expect(many.moods).toEqual(['happy', 'excited', 'calm', 'okay', 'sad'])
  })

  it('returns an empty result without a sleep key for empty or non-string input', () => {
    for (const v of ['', '   \n', null, undefined, 42, {}] as unknown[]) {
      const r = interpretTranscript(v as string)
      expect(r).toEqual({ moods: [], symptoms: [] })
      expect('sleep' in r).toBe(false)
    }
  })

  it('ignores text past 20000 characters', () => {
    const text = 'x '.repeat(10000) + ' stressed headache'
    expect(text.length).toBeGreaterThan(20000)
    expect(interpretTranscript(text)).toEqual({ moods: [], symptoms: [] })
    expect(interpretTranscript('stressed ' + 'x '.repeat(15000)).moods).toEqual(['stressed'])
  })

  it('property: never throws and only returns valid, unique ids', () => {
    const words = fc.constantFrom('not', 'no', 'stressed', 'happy', 'headache', 'sleep', 'slept', 'well', "couldn't", 'tired', 'okay', 'neend', 'nahi', 'sad', ',', '.')
    const sentence = fc.array(words, { maxLength: 30 }).map((w) => w.join(' '))
    fc.assert(
      fc.property(fc.oneof(fc.string({ maxLength: 300 }), fc.fullUnicodeString({ maxLength: 100 }), sentence), (s) => {
        const r = interpretTranscript(s)
        expect(r.moods.length).toBeLessThanOrEqual(5)
        expect(new Set(r.moods).size).toBe(r.moods.length)
        expect(new Set(r.symptoms).size).toBe(r.symptoms.length)
        r.moods.forEach((m) => expect(MOOD_IDS as readonly string[]).toContain(m))
        r.symptoms.forEach((x) => expect(SYMPTOM_IDS).toContain(x))
        if (r.sleep !== undefined) expect(SLEEP_IDS as readonly string[]).toContain(r.sleep)
      }),
      { numRuns: 200 },
    )
  })
})

describe('buildVoiceEntry', () => {
  it('returns null for empty or blank transcripts', () => {
    expect(buildVoiceEntry({ transcript: '' })).toBeNull()
    expect(buildVoiceEntry({ transcript: '  \n ' })).toBeNull()
  })

  it('trims, clamps and rounds', () => {
    expect(buildVoiceEntry({ transcript: '  hi  ' })).toEqual({ transcript: 'hi' })
    expect(buildVoiceEntry({ transcript: 'a', durationSec: 99999 })?.durationSec).toBe(3600)
    expect(buildVoiceEntry({ transcript: 'a', durationSec: -5 })?.durationSec).toBe(0)
    expect(buildVoiceEntry({ transcript: 'a', durationSec: 12.6 })?.durationSec).toBe(13)
    expect(buildVoiceEntry({ transcript: 'a', durationSec: NaN })).not.toHaveProperty('durationSec')
  })

  it('drops invalid fields', () => {
    const r = buildVoiceEntry({
      transcript: 'a',
      time: '25:00',
      moods: ['happy', 'bogus'],
      symptoms: ['cramps', 'bogus'],
      sleep: 'great',
      audioFileId: 'not-a-uuid',
      language: 'english-india-long',
    })
    expect(r).toEqual({ transcript: 'a', moods: ['happy'], symptoms: ['cramps'] })
    expect(buildVoiceEntry({ transcript: 'a', language: 'en-IN-with-a-very-long-suffix' })).not.toHaveProperty('language')
    expect(buildVoiceEntry({ transcript: 'a', language: 'x' })).not.toHaveProperty('language')
  })

  it('keeps valid fields', () => {
    const r = buildVoiceEntry({ transcript: 'a', time: '07:45', sleep: 'good', audioFileId: UUID, language: 'en-IN', edited: true })
    expect(r).toEqual({ transcript: 'a', time: '07:45', sleep: 'good', audioFileId: UUID, language: 'en-IN', edited: true })
    expect(buildVoiceEntry({ transcript: 'a', edited: false })).not.toHaveProperty('edited')
  })

  it('slugifies and de-duplicates tags, max 12', () => {
    expect(buildVoiceEntry({ transcript: 'a', tags: ['Self Care', 'self-care', '  ', '123'] })?.tags).toEqual(['self-care'])
    const many = Array.from({ length: 30 }, (_, i) => `tag${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`)
    expect(buildVoiceEntry({ transcript: 'a', tags: many })?.tags).toHaveLength(12)
  })

  it('caps moods at 5 and de-duplicates', () => {
    const r = buildVoiceEntry({ transcript: 'a', moods: ['happy', 'happy', ...MOOD_IDS] })
    expect(r?.moods).toHaveLength(5)
    expect(new Set(r?.moods).size).toBe(5)
  })

  it('property: output always satisfies the server contract', () => {
    const junk = fc.oneof(fc.string({ maxLength: 40 }), fc.constantFrom(...MOOD_IDS, ...SYMPTOM_IDS, ...SLEEP_IDS, UUID, 'en-IN', '07:30'))
    fc.assert(
      fc.property(
        fc.record({
          transcript: fc.string({ maxLength: 200 }),
          time: junk,
          durationSec: fc.oneof(fc.double({ noNaN: false }), fc.integer()),
          moods: fc.array(junk, { maxLength: 15 }),
          symptoms: fc.array(junk, { maxLength: 30 }),
          sleep: junk,
          tags: fc.array(junk, { maxLength: 30 }),
          audioFileId: junk,
          language: junk,
          edited: fc.boolean(),
        }),
        (input) => {
          const r = buildVoiceEntry(input)
          if (!r) {
            expect(input.transcript.trim()).toBe('')
            return
          }
          expect(r.transcript.length).toBeGreaterThanOrEqual(1)
          expect(r.transcript.length).toBeLessThanOrEqual(20000)
          if (r.time !== undefined) expect(r.time).toMatch(/^([01]\d|2[0-3]):[0-5]\d$/)
          if (r.durationSec !== undefined) {
            expect(Number.isInteger(r.durationSec)).toBe(true)
            expect(r.durationSec).toBeGreaterThanOrEqual(0)
            expect(r.durationSec).toBeLessThanOrEqual(3600)
          }
          expect(r.moods?.length ?? 0).toBeLessThanOrEqual(5)
          r.moods?.forEach((m) => expect(MOOD_IDS as readonly string[]).toContain(m))
          expect(r.symptoms?.length ?? 0).toBeLessThanOrEqual(20)
          r.symptoms?.forEach((x) => expect(SYMPTOM_IDS).toContain(x))
          if (r.sleep !== undefined) expect(SLEEP_IDS as readonly string[]).toContain(r.sleep)
          expect(r.tags?.length ?? 0).toBeLessThanOrEqual(12)
          r.tags?.forEach((t) => expect(t).toMatch(TAG_RE))
          expect(new Set(r.tags).size).toBe(r.tags?.length ?? 0)
          if (r.audioFileId !== undefined) expect(r.audioFileId).toMatch(/^[0-9a-f-]{36}$/i)
          if (r.language !== undefined) {
            expect(r.language).toMatch(LANG_RE)
            expect(r.language.length).toBeLessThanOrEqual(20)
          }
          if ('edited' in r) expect(r.edited).toBe(true)
        },
      ),
      { numRuns: 300 },
    )
  })
})

describe('searchVoiceEntries', () => {
  const entries = [
    { id: 1, transcript: 'Long walk in the park', tags: ['self-care'], moods: ['happy'] },
    { id: 2, transcript: 'Bad day at work', tags: ['work_stress'], moods: ['stressed', 'tired'] },
    { id: 3, transcript: 'Quiet evening', moods: ['calm'] },
  ]
  const ids = (xs: { id: number }[]) => xs.map((e) => e.id)

  it('matches transcript, tags, mood id and mood label', () => {
    expect(ids(searchVoiceEntries(entries, 'WALK'))).toEqual([1])
    expect(ids(searchVoiceEntries(entries, 'self care'))).toEqual([1])
    expect(ids(searchVoiceEntries(entries, 'self-care'))).toEqual([1])
    expect(ids(searchVoiceEntries(entries, 'work stress'))).toEqual([2])
    expect(ids(searchVoiceEntries(entries, 'tired'))).toEqual([2])
    expect(ids(searchVoiceEntries(entries, 'Calm'))).toEqual([3])
  })

  it('filters by mood and returns everything for an empty query', () => {
    expect(ids(searchVoiceEntries(entries, ''))).toEqual([1, 2, 3])
    expect(ids(searchVoiceEntries(entries, '   '))).toEqual([1, 2, 3])
    expect(ids(searchVoiceEntries(entries, '', 'stressed'))).toEqual([2])
    expect(ids(searchVoiceEntries(entries, 'day', 'happy'))).toEqual([])
    expect(ids(searchVoiceEntries(entries, '', null))).toEqual([1, 2, 3])
  })
})

describe('fmtDuration and hhmm', () => {
  it('formats mm:ss', () => {
    expect(fmtDuration(0)).toBe('00:00')
    expect(fmtDuration(65)).toBe('01:05')
    expect(fmtDuration(65.9)).toBe('01:05')
    expect(fmtDuration(-10)).toBe('00:00')
    expect(fmtDuration(3600)).toBe('60:00')
  })
  it('formats local HH:mm', () => {
    expect(hhmm(new Date(2024, 0, 2, 7, 5))).toBe('07:05')
    expect(hhmm(new Date(2024, 0, 2, 23, 59))).toBe('23:59')
  })
})

/* --------------------------------- speech --------------------------------- */

class FakeRecorder {
  static supported: string[] = ['audio/webm;codecs=opus', 'audio/webm']
  static isTypeSupported = (t: string) => FakeRecorder.supported.includes(t)
  static last: FakeRecorder | null = null
  state: 'inactive' | 'recording' | 'paused' = 'inactive'
  mimeType: string
  ondataavailable: ((e: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  onerror: (() => void) | null = null
  constructor(
    public stream: unknown,
    opts?: { mimeType?: string },
  ) {
    this.mimeType = opts?.mimeType ?? ''
    FakeRecorder.last = this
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

const setMediaDevices = (value: unknown) =>
  Object.defineProperty(navigator, 'mediaDevices', { value, configurable: true, writable: true })

describe('speech helpers', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    delete (navigator as unknown as Record<string, unknown>).mediaDevices
  })

  it('extensionFor maps MIME types', () => {
    expect(extensionFor('audio/webm;codecs=opus')).toBe('webm')
    expect(extensionFor('audio/ogg')).toBe('ogg')
    expect(extensionFor('audio/mp4')).toBe('m4a')
    expect(extensionFor('audio/mpeg')).toBe('mp3')
    expect(extensionFor('audio/wav')).toBe('wav')
    expect(extensionFor('whatever')).toBe('webm')
  })

  it('pickMimeType follows the preference list', () => {
    expect(pickMimeType()).toBe('')
    vi.stubGlobal('MediaRecorder', FakeRecorder)
    expect(pickMimeType()).toBe('audio/webm;codecs=opus')
    FakeRecorder.supported = ['audio/mp4']
    expect(pickMimeType()).toBe('audio/mp4')
    FakeRecorder.supported = ['nothing']
    expect(pickMimeType()).toBe('')
    FakeRecorder.supported = ['audio/webm;codecs=opus', 'audio/webm']
  })

  it('supportsRecording is false without mediaDevices', () => {
    vi.stubGlobal('MediaRecorder', FakeRecorder)
    expect(supportsRecording()).toBe(false)
    setMediaDevices({ getUserMedia: vi.fn() })
    expect(supportsRecording()).toBe(true)
  })
})

describe('createRecorder', () => {
  let stopTrack: ReturnType<typeof vi.fn>
  let getUserMedia: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.useFakeTimers()
    stopTrack = vi.fn()
    getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] })
    setMediaDevices({ getUserMedia })
    vi.stubGlobal('MediaRecorder', FakeRecorder)
    FakeRecorder.last = null
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    delete (navigator as unknown as Record<string, unknown>).mediaDevices
  })

  it('starts recording', async () => {
    const states: string[] = []
    const r = createRecorder({ onState: (s) => states.push(s) })
    expect(r.state()).toBe('idle')
    expect(await r.start()).toEqual({ ok: true })
    expect(r.state()).toBe('recording')
    expect(states).toEqual(['recording'])
    r.dispose()
  })

  it('reports unsupported without mediaDevices', async () => {
    delete (navigator as unknown as Record<string, unknown>).mediaDevices
    const res = await createRecorder().start()
    expect(res).toMatchObject({ ok: false, kind: 'unsupported' })
  })

  it('pause and resume stop and restart the clock', async () => {
    const r = createRecorder()
    await r.start()
    await vi.advanceTimersByTimeAsync(3000)
    expect(r.elapsed()).toBe(3)
    r.pause()
    expect(r.state()).toBe('paused')
    await vi.advanceTimersByTimeAsync(5000)
    expect(r.elapsed()).toBe(3)
    r.resume()
    expect(r.state()).toBe('recording')
    await vi.advanceTimersByTimeAsync(2000)
    expect(r.elapsed()).toBe(5)
    r.dispose()
  })

  it('stop resolves the recording', async () => {
    const r = createRecorder()
    await r.start()
    await vi.advanceTimersByTimeAsync(4000)
    const res = await r.stop()
    expect(res).not.toBeNull()
    expect(res!.durationSec).toBe(4)
    expect(res!.mimeType).toBe('audio/webm;codecs=opus')
    expect(res!.blob.size).toBe(3)
    expect(r.state()).toBe('stopped')
    expect(stopTrack).toHaveBeenCalled()
  })

  it('stop without a recording resolves null', async () => {
    expect(await createRecorder().stop()).toBeNull()
  })

  it('maps a denied microphone to a permission error', async () => {
    getUserMedia.mockRejectedValue(Object.assign(new Error('denied'), { name: 'NotAllowedError' }))
    const res = await createRecorder().start()
    expect(res).toMatchObject({ ok: false, kind: 'permission' })
  })

  it('maps other getUserMedia failures to failed', async () => {
    getUserMedia.mockRejectedValue(Object.assign(new Error('none'), { name: 'NotFoundError' }))
    expect(await createRecorder().start()).toMatchObject({ ok: false, kind: 'failed' })
  })

  it('stops by itself at maxSeconds and calls onAutoStop', async () => {
    const onAutoStop = vi.fn()
    const r = createRecorder({ maxSeconds: 2, onAutoStop })
    await r.start()
    await vi.advanceTimersByTimeAsync(2600)
    expect(r.state()).toBe('stopped')
    expect(onAutoStop).toHaveBeenCalledTimes(1)
    expect(onAutoStop.mock.calls[0][0]).toMatchObject({ durationSec: 2 })
  })

  it('dispose stops the media tracks', async () => {
    const r = createRecorder()
    await r.start()
    r.dispose()
    expect(stopTrack).toHaveBeenCalled()
    expect(r.state()).toBe('idle')
  })
})

describe('createLiveTranscriber', () => {
  class FakeSpeech {
    static instances: FakeSpeech[] = []
    lang = ''
    continuous = false
    interimResults = false
    onresult: ((e: unknown) => void) | null = null
    onerror: ((e: unknown) => void) | null = null
    onend: (() => void) | null = null
    started = false
    stopped = false
    constructor() {
      FakeSpeech.instances.push(this)
    }
    start() {
      this.started = true
    }
    stop() {
      this.stopped = true
    }
    abort() {
      this.stopped = true
    }
  }
  const last = () => FakeSpeech.instances[FakeSpeech.instances.length - 1]
  const result = (parts: Array<[string, boolean]>, resultIndex = 0) => ({
    resultIndex,
    results: parts.map(([transcript, isFinal]) => Object.assign([{ transcript }], { isFinal })),
  })
  const w = window as unknown as Record<string, unknown>

  beforeEach(() => {
    FakeSpeech.instances = []
    w.SpeechRecognition = FakeSpeech
  })
  afterEach(() => {
    delete w.SpeechRecognition
    delete w.webkitSpeechRecognition
  })

  it('start returns false when unsupported', () => {
    delete w.SpeechRecognition
    expect(supportsLiveTranscription()).toBe(false)
    expect(createLiveTranscriber('en-IN').start()).toBe(false)
  })

  it('reports final and interim text', () => {
    const onText = vi.fn()
    const t = createLiveTranscriber('en-IN', onText)
    expect(t.start()).toBe(true)
    expect(last().lang).toBe('en-IN')
    expect(last().continuous).toBe(true)
    expect(last().interimResults).toBe(true)
    last().onresult!(result([['hello there', true], ['how are', false]]))
    expect(onText).toHaveBeenLastCalledWith('hello there how are')
    expect(t.text()).toBe('hello there how are')
  })

  it('restarts after onend while listening', () => {
    const t = createLiveTranscriber('en-IN')
    t.start()
    const first = last()
    first.onresult!(result([['one', true]]))
    first.onend!()
    expect(FakeSpeech.instances).toHaveLength(2)
    expect(last().started).toBe(true)
    last().onresult!(result([['two', true]]))
    expect(t.text()).toBe('one two')
  })

  it('does not restart after a not-allowed error', () => {
    const onError = vi.fn()
    const t = createLiveTranscriber('en-IN', undefined, onError)
    t.start()
    last().onerror!({ error: 'not-allowed' })
    last().onend!()
    expect(onError).toHaveBeenCalledWith('not-allowed')
    expect(FakeSpeech.instances).toHaveLength(1)
  })

  it('ignores no-speech errors quietly', () => {
    const onError = vi.fn()
    createLiveTranscriber('en-IN', undefined, onError).start()
    last().onerror!({ error: 'no-speech' })
    expect(onError).not.toHaveBeenCalled()
  })

  it('stop returns the text, including an unfinished phrase, and does not restart', () => {
    const t = createLiveTranscriber('en-IN')
    t.start()
    const r = last()
    r.onresult!(result([['done', true], ['unfinished', false]]))
    expect(t.stop()).toBe('done unfinished')
    expect(r.stopped).toBe(true)
    r.onend?.()
    expect(FakeSpeech.instances).toHaveLength(1)
  })
})

/* -------------------------------- filesApi -------------------------------- */

describe('filesApi', () => {
  const fetchMock = vi.fn()
  const reply = (status: number, body = '', blob?: Blob) => ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
    blob: async () => blob ?? new Blob([]),
  })

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    localStorage.clear()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('upload sends file and purpose with a bare content type', async () => {
    const meta = { id: UUID, purpose: 'voice_entry' }
    fetchMock.mockResolvedValue(reply(200, JSON.stringify(meta)))
    const out = await filesApi.upload(new Blob(['x'], { type: 'audio/webm;codecs=opus' }), 'voice_entry', 'note.webm')
    expect(out).toEqual(meta)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/files')
    expect(init.method).toBe('POST')
    const form = init.body as FormData
    const file = form.get('file') as File
    expect(file.type).toBe('audio/webm')
    expect(file.name).toBe('note.webm')
    expect(form.get('purpose')).toBe('voice_entry')
    expect(init.headers['Content-Type']).toBeUndefined()
  })

  it('download sends the bearer token and returns the blob', async () => {
    localStorage.setItem('bloomly.token', 'tok123')
    const blob = new Blob(['audio'], { type: 'audio/webm' })
    fetchMock.mockResolvedValue(reply(200, '', blob))
    const out = await filesApi.download(UUID)
    expect(out).toBe(blob)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`/api/files/${UUID}`)
    expect(init.headers.Authorization).toBe('Bearer tok123')
  })

  it('download maps 404 to a friendly ApiError', async () => {
    fetchMock.mockResolvedValue(reply(404))
    const err = await filesApi.download(UUID).catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.status).toBe(404)
    expect(err.message).toBe('That recording is no longer available.')
  })

  it('download maps a network failure to an ApiError', async () => {
    fetchMock.mockRejectedValue(new TypeError('offline'))
    const err = await filesApi.download(UUID).catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.status).toBe(0)
  })

  it('remove sends DELETE /api/files/{id}', async () => {
    fetchMock.mockResolvedValue(reply(204))
    await filesApi.remove(UUID)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`/api/files/${UUID}`)
    expect(init.method).toBe('DELETE')
  })
})

