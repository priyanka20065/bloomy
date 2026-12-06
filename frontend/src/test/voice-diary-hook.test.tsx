import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import { ToastProvider } from '../components/ui/Toast'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { todayISO } from '../lib/dates'
import { useVoiceDiary } from '../lib/hooks/useVoiceDiary'

const TODAY = todayISO()
const FILE_ID = '11111111-2222-3333-4444-555555555555'
interface Rec { id: string; type: string; clientId: string | null; date: string | null; data: Record<string, unknown>; createdAt: string; updatedAt: string }
interface Call { method: string; url: string; body: any; headers: Record<string, string> }
type Seed = { type: string; date: string | null; data: Record<string, unknown> }

function fakeApi(opts: { seed?: Seed[]; failUpload?: boolean; failVoicePost?: boolean } = {}) {
  const calls: Call[] = []
  const store: Rec[] = (opts.seed ?? []).map((r, i) => ({ ...r, id: `seed-${i}`, clientId: null, createdAt: '2025-01-01', updatedAt: '' }))
  let n = 0
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const isForm = init?.body instanceof FormData
    const body = init?.body && !isForm ? JSON.parse(String(init.body)) : isForm ? init!.body : null
    calls.push({ method, url, body, headers: (init?.headers ?? {}) as Record<string, string> })
    if (url.startsWith('/api/files')) {
      if (method === 'POST') {
        if (opts.failUpload) return json({ error: 'boom' }, 500)
        return json({ id: FILE_ID, purpose: 'voice', contentType: 'audio/webm', sizeBytes: 3, originalName: 'x', createdAt: '' })
      }
      if (method === 'DELETE') return new Response(null, { status: 204 })
      return new Response(new Blob(['abc'], { type: 'audio/webm' }), { status: 200 })
    }
    const m = /\/api\/records\/([a-z_]+)(?:\/([^?]+))?(?:\?(.*))?/.exec(url)
    if (!m) return json({ error: 'nope' }, 404)
    const [, type, id, qs] = m
    if (method === 'GET') {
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
    if (type === 'voice_entry' && opts.failVoicePost) return json({ error: 'boom' }, 500)
    const rec: Rec = { id: `new-${++n}`, type, clientId: body.clientId ?? null, date: body.date ?? null, data: body.data, createdAt: '2025-06-01', updatedAt: '' }
    store.push(rec)
    return json(rec)
  })
  vi.stubGlobal('fetch', fn)
  return { calls, store }
}

function mount() {
  localStorage.setItem('bloomly.token', 'tok')
  localStorage.setItem('bloomly.user', JSON.stringify({ id: '1', email: 'e@b.co', name: 'Elena Rose', profile: { onboardingCompleted: true } }))
  const bus = createReactionBus()
  const react = vi.spyOn(bus, 'react')
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter>
      <AuthProvider>
        <ToastProvider>
          <BunnyBusProvider bus={bus}>{children}</BunnyBusProvider>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>
  )
  const view = renderHook(() => useVoiceDiary(), { wrapper })
  return { ...view, react }
}
const ready = (r: { result: { current: { loading: boolean } } }) => waitFor(() => expect(r.result.current.loading).toBe(false))
const posts = (calls: Call[], part: string) => calls.filter((c) => c.method === 'POST' && c.url.includes(part))
const ENTRY = { transcript: 'Slept well, a bit of a headache.', time: '08:30', moods: ['happy'], symptoms: ['headache'], tags: ['morning'] }

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('useVoiceDiary', () => {
  it('saves without audio: one voice_entry POST, no file call', async () => {
    const { calls } = fakeApi()
    const v = mount()
    await ready(v)
    let res: Awaited<ReturnType<typeof v.result.current.save>>
    await act(async () => {
      res = await v.result.current.save({ date: TODAY, entry: ENTRY })
    })
    expect(res!.entry?.transcript).toBe(ENTRY.transcript)
    expect(posts(calls, '/records/voice_entry')).toHaveLength(1)
    expect(posts(calls, '/records/voice_entry')[0].body).toMatchObject({
      date: TODAY,
      data: { transcript: ENTRY.transcript, time: '08:30', moods: ['happy'], symptoms: ['headache'], tags: ['morning'] },
    })
    expect(calls.some((c) => c.url.startsWith('/api/files'))).toBe(false)
    await waitFor(() => expect(v.result.current.entries).toHaveLength(1))
  })

  it('refuses an empty transcript without sending anything', async () => {
    const { calls } = fakeApi()
    const v = mount()
    await ready(v)
    const before = calls.length
    let res: any
    await act(async () => {
      res = await v.result.current.save({ date: TODAY, entry: { transcript: '   ' } })
    })
    expect(res.entry).toBeNull()
    expect(res.warnings).toEqual(['Add a few words before saving.'])
    expect(calls.length).toBe(before)
  })

  it('uploads audio first, then saves the entry with audioFileId', async () => {
    const { calls } = fakeApi()
    const v = mount()
    await ready(v)
    let res: any
    await act(async () => {
      res = await v.result.current.save({ date: TODAY, entry: ENTRY, audio: { blob: new Blob(['abc'], { type: 'audio/webm' }), mimeType: 'audio/webm' } })
    })
    const sent = calls.filter((c) => c.method === 'POST')
    expect(sent[0].url).toBe('/api/files')
    expect(sent[0].body).toBeInstanceOf(FormData)
    expect(sent[0].body.get('purpose')).toBe('voice')
    expect((sent[0].body.get('file') as File).name).toBe(`voice-${TODAY}-0830.webm`)
    expect(sent[1].url).toContain('/records/voice_entry')
    expect(sent[1].body.data.audioFileId).toBe(FILE_ID)
    expect(res.audioSaved).toBe(true)
  })

  it('keeps the entry when the audio upload fails', async () => {
    const { calls } = fakeApi({ failUpload: true })
    const v = mount()
    await ready(v)
    let res: any
    await act(async () => {
      res = await v.result.current.save({ date: TODAY, entry: ENTRY, audio: { blob: new Blob(['abc']), mimeType: 'audio/webm' } })
    })
    expect(res.entry).not.toBeNull()
    expect(res.audioSaved).toBe(false)
    expect(res.warnings).toContain('Your audio could not be saved, but your words were.')
    expect(posts(calls, '/records/voice_entry')[0].body.data.audioFileId).toBeUndefined()
  })

  it('deletes the uploaded file when the entry cannot be saved', async () => {
    const { calls } = fakeApi({ failVoicePost: true })
    const v = mount()
    await ready(v)
    let res: any
    await act(async () => {
      res = await v.result.current.save({ date: TODAY, entry: ENTRY, audio: { blob: new Blob(['abc']), mimeType: 'audio/webm' } })
    })
    expect(res.entry).toBeNull()
    expect(calls.some((c) => c.method === 'DELETE' && c.url === `/api/files/${FILE_ID}`)).toBe(true)
  })

  it('also logs the mood with source voice', async () => {
    const { calls } = fakeApi()
    const v = mount()
    await ready(v)
    let res: any
    await act(async () => {
      res = await v.result.current.save({ date: TODAY, entry: ENTRY, alsoLogMood: true })
    })
    expect(res.moodLogged).toBe(true)
    const mood = posts(calls, '/records/mood_log')
    expect(mood).toHaveLength(1)
    expect(mood[0].body.data).toMatchObject({ mood: 'happy', source: 'voice' })
  })

  it('merges symptoms into the existing cycle log', async () => {
    const { calls } = fakeApi({ seed: [{ type: 'cycle_log', date: TODAY, data: { flow: 'light', symptoms: ['cramps'] } }] })
    const v = mount()
    await ready(v)
    let res: any
    await act(async () => {
      res = await v.result.current.save({ date: TODAY, entry: ENTRY, alsoLogSymptoms: true })
    })
    expect(res.symptomsLogged).toBe(true)
    const put = calls.find((c) => c.method === 'PUT' && c.url.includes('/records/cycle_log'))!
    expect(put.body.data.flow).toBe('light')
    expect(put.body.data.symptoms).toEqual(['cramps', 'headache'])
  })

  it('update sets edited and keeps the audio file', async () => {
    const { calls } = fakeApi({ seed: [{ type: 'voice_entry', date: TODAY, data: { transcript: 'Hello there', audioFileId: FILE_ID, moods: ['calm'] } }] })
    const v = mount()
    await waitFor(() => expect(v.result.current.entries).toHaveLength(1))
    let out: any
    await act(async () => {
      out = await v.result.current.update(v.result.current.entries[0], { transcript: 'Hello again', moods: [] })
    })
    expect(out.edited).toBe(true)
    const put = calls.find((c) => c.method === 'PUT')!
    expect(put.body.data).toEqual({ transcript: 'Hello again', audioFileId: FILE_ID, edited: true })
  })

  it('remove deletes the record, then the audio file', async () => {
    const { calls } = fakeApi({ seed: [{ type: 'voice_entry', date: TODAY, data: { transcript: 'Bye', audioFileId: FILE_ID } }] })
    const v = mount()
    await waitFor(() => expect(v.result.current.entries).toHaveLength(1))
    let ok = false
    await act(async () => {
      ok = await v.result.current.remove(v.result.current.entries[0])
    })
    expect(ok).toBe(true)
    const dels = calls.filter((c) => c.method === 'DELETE').map((c) => c.url)
    expect(dels[0]).toContain('/records/voice_entry/seed-0')
    await waitFor(() => expect(dels.length + calls.filter((c) => c.method === 'DELETE').length).toBeGreaterThan(0))
    expect(calls.filter((c) => c.method === 'DELETE').map((c) => c.url)).toContain(`/api/files/${FILE_ID}`)
    expect(v.result.current.entries).toHaveLength(0)
  })

  it('audioUrl downloads with the Bearer token and caches', async () => {
    const { calls } = fakeApi()
    const create = vi.fn(() => 'blob:one')
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() }))
    const v = mount()
    await ready(v)
    let a: string | null = null
    let b: string | null = null
    await act(async () => {
      a = await v.result.current.audioUrl(FILE_ID)
      b = await v.result.current.audioUrl(FILE_ID)
    })
    expect(a).toBe('blob:one')
    expect(b).toBe('blob:one')
    const gets = calls.filter((c) => c.method === 'GET' && c.url === `/api/files/${FILE_ID}`)
    expect(gets).toHaveLength(1)
    expect(gets[0].headers.Authorization).toBe('Bearer tok')
  })

  it('bunny comforts after a stressed entry', async () => {
    fakeApi()
    const v = mount()
    await ready(v)
    await act(async () => {
      await v.result.current.save({ date: TODAY, entry: { transcript: 'So stressed today.', moods: ['stressed'] } })
    })
    expect(v.react.mock.calls.some((c) => c[0] === 'sad')).toBe(true)
  })
})
