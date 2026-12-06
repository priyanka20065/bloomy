import { act, renderHook, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import { ToastProvider } from '../components/ui/Toast'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { todayISO } from '../lib/dates'
import { useNotes } from '../lib/hooks/useNotes'
import type { Note } from '../lib/notes'

const TODAY = todayISO()
const fid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
interface Rec { id: string; type: string; clientId: string | null; date: string | null; data: Record<string, unknown>; createdAt: string; updatedAt: string }
interface Call { method: string; url: string; body: any; headers: Record<string, string> }
type Seed = { date: string | null; data: Record<string, unknown> }

function fakeApi(opts: { seed?: Seed[]; failNotePost?: boolean } = {}) {
  const calls: Call[] = []
  const store: Rec[] = (opts.seed ?? []).map((r, i) => ({ ...r, type: 'note', id: `seed-${i}`, clientId: null, createdAt: '2025-01-01', updatedAt: '' }))
  const fileStore: any[] = []
  let n = 0
  let f = 0
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const isForm = init?.body instanceof FormData
    const body = init?.body && !isForm ? JSON.parse(String(init.body)) : isForm ? init!.body : null
    calls.push({ method, url, body, headers: (init?.headers ?? {}) as Record<string, string> })
    if (url.startsWith('/api/files')) {
      const id = /^\/api\/files\/([^?]+)/.exec(url)?.[1]
      if (method === 'POST') {
        const file = (body as FormData).get('file') as File
        const meta = { id: fid(++f), purpose: 'note', contentType: file.type, sizeBytes: file.size, originalName: file.name, createdAt: '' }
        fileStore.push(meta)
        return json(meta)
      }
      if (method === 'DELETE') {
        fileStore.splice(fileStore.findIndex((m) => m.id === id), 1)
        return new Response(null, { status: 204 })
      }
      if (id) return new Response(new Blob(['abc'], { type: 'image/png' }), { status: 200 })
      return json(fileStore)
    }
    const m = /\/api\/records\/([a-z_]+)(?:\/([^?]+))?/.exec(url)
    if (!m) return json({ error: 'nope' }, 404)
    const [, type, id] = m
    if (method === 'GET') return json(store.filter((r) => r.type === type))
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
    if (opts.failNotePost) return json({ error: 'boom' }, 500)
    const rec: Rec = { id: `new-${++n}`, type, clientId: body.clientId ?? null, date: body.date ?? null, data: body.data, createdAt: '2025-06-01', updatedAt: '' }
    store.push(rec)
    return json(rec)
  })
  vi.stubGlobal('fetch', fn)
  return { calls, store, fileStore }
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
  return { ...renderHook(() => useNotes(), { wrapper }), react }
}
const ready = (r: { result: { current: { loading: boolean } } }) => waitFor(() => expect(r.result.current.loading).toBe(false))
const of = (calls: Call[], method: string, part: string) => calls.filter((c) => c.method === method && c.url.includes(part))
const png = (name = 'a.png') => new File(['x'], name, { type: 'image/png' })

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('useNotes', () => {
  it('loads notes sorted, split into active and archived, with the file list', async () => {
    const { calls } = fakeApi({
      seed: [
        { date: TODAY, data: { kind: 'text', title: 'plain' } },
        { date: TODAY, data: { kind: 'text', title: 'pinned', pinned: true } },
        { date: TODAY, data: { kind: 'text', title: 'old', archived: true } },
      ],
    })
    const v = mount()
    await ready(v)
    expect(v.result.current.active.map((n) => n.title)).toEqual(['pinned', 'plain'])
    expect(v.result.current.archived.map((n) => n.title)).toEqual(['old'])
    expect(calls.some((c) => c.url === '/api/files?purpose=note')).toBe(true)
  })

  it('creates a text note with the exact POST body', async () => {
    const { calls } = fakeApi()
    const v = mount()
    await ready(v)
    let saved: Note | null = null
    await act(async () => {
      saved = await v.result.current.create({ kind: 'text', title: ' Hello ', body: 'World', tags: ['Self Care'], color: 'sage' })
    })
    expect(saved).not.toBeNull()
    const post = of(calls, 'POST', '/records/note')
    expect(post).toHaveLength(1)
    expect(post[0].body).toMatchObject({ date: TODAY, data: { kind: 'text', title: 'Hello', body: 'World', tags: ['self-care'], color: 'sage' } })
    expect(Object.keys(post[0].body.data).sort()).toEqual(['body', 'color', 'kind', 'tags', 'title'])
    expect(v.result.current.notes).toHaveLength(1)
    expect(v.react).not.toHaveBeenCalled()
  })

  it('refuses an empty note with a toast and sends nothing', async () => {
    const { calls } = fakeApi()
    const v = mount()
    await ready(v)
    const before = calls.length
    let saved: Note | null = {} as Note
    await act(async () => {
      saved = await v.result.current.create({ kind: 'text', title: '  ' })
    })
    expect(saved).toBeNull()
    expect(calls.length).toBe(before)
    expect(await screen.findByText('Add a title, some text or a checklist item')).toBeTruthy()
  })

  it('uploads a PNG before the note POST and attaches its id', async () => {
    const { calls } = fakeApi()
    const v = mount()
    await ready(v)
    await act(async () => {
      await v.result.current.create({ kind: 'text', body: 'with photo' }, [png()])
    })
    const posts = calls.filter((c) => c.method === 'POST')
    expect(posts[0].url).toBe('/api/files')
    expect(posts[0].body.get('purpose')).toBe('note')
    expect(posts[1].url).toContain('/records/note')
    expect(posts[1].body.data.attachments).toEqual([fid(1)])
    await waitFor(() => expect(v.result.current.files.has(fid(1))).toBe(true))
  })

  it('deletes the uploaded file when the note POST fails', async () => {
    const { calls, fileStore } = fakeApi({ failNotePost: true })
    const v = mount()
    await ready(v)
    let saved: Note | null = {} as Note
    await act(async () => {
      saved = await v.result.current.create({ kind: 'text', body: 'x' }, [png()])
    })
    expect(saved).toBeNull()
    expect(of(calls, 'DELETE', `/api/files/${fid(1)}`)).toHaveLength(1)
    expect(fileStore).toHaveLength(0)
  })

  it('update merges the patch over the note and PUTs with the same date', async () => {
    const { calls } = fakeApi({ seed: [{ date: '2025-05-05', data: { kind: 'text', title: 'a', body: 'b', pinned: true, tags: ['x'] } }] })
    const v = mount()
    await ready(v)
    await act(async () => {
      await v.result.current.update(v.result.current.notes[0], { title: 'new', pinned: false })
    })
    const put = of(calls, 'PUT', '/records/note/seed-0')
    expect(put).toHaveLength(1)
    expect(put[0].body).toEqual({ date: '2025-05-05', data: { kind: 'text', title: 'new', body: 'b', tags: ['x'] } })
  })

  it('toggleItem flips one item', async () => {
    const { calls } = fakeApi({ seed: [{ date: TODAY, data: { kind: 'checklist', items: [{ text: 'a' }, { text: 'b', done: true }] } }] })
    const v = mount()
    await ready(v)
    await act(async () => {
      await v.result.current.toggleItem(v.result.current.notes[0], 0)
    })
    expect(of(calls, 'PUT', 'seed-0')[0].body.data.items).toEqual([{ text: 'a', done: true }, { text: 'b', done: true }])
    await act(async () => {
      await v.result.current.toggleItem(v.result.current.notes[0], 1)
    })
    expect(of(calls, 'PUT', 'seed-0')[1].body.data.items).toEqual([{ text: 'a', done: true }, { text: 'b' }])
  })

  it('toggleArchive unpins, and togglePin pins', async () => {
    const { calls } = fakeApi({ seed: [{ date: TODAY, data: { kind: 'text', title: 'a', pinned: true } }] })
    const v = mount()
    await ready(v)
    await act(async () => {
      await v.result.current.toggleArchive(v.result.current.notes[0])
    })
    expect(of(calls, 'PUT', 'seed-0')[0].body.data).toEqual({ kind: 'text', title: 'a', archived: true })
    expect(v.result.current.archived).toHaveLength(1)
    await act(async () => {
      await v.result.current.toggleArchive(v.result.current.notes[0])
      await v.result.current.togglePin(v.result.current.notes[0])
    })
    expect(of(calls, 'PUT', 'seed-0')[1].body.data).toEqual({ kind: 'text', title: 'a' })
  })

  it('remove deletes the record, then its files', async () => {
    const { calls } = fakeApi({ seed: [{ date: TODAY, data: { kind: 'text', title: 'a', attachments: [fid(7)] } }] })
    const v = mount()
    await ready(v)
    let ok = false
    await act(async () => {
      ok = await v.result.current.remove(v.result.current.notes[0])
    })
    expect(ok).toBe(true)
    const dels = calls.filter((c) => c.method === 'DELETE').map((c) => c.url)
    expect(dels).toEqual(['/api/records/note/seed-0', `/api/files/${fid(7)}`])
    expect(v.result.current.notes).toHaveLength(0)
  })

  it('addFiles stops at 10 attachments with a toast and does not upload the extra file', async () => {
    const nine = Array.from({ length: 9 }, (_, i) => fid(100 + i))
    const { calls } = fakeApi({ seed: [{ date: TODAY, data: { kind: 'text', title: 'a', attachments: nine } }] })
    const v = mount()
    await ready(v)
    await act(async () => {
      await v.result.current.addFiles(v.result.current.notes[0], [png('1.png'), png('2.png')])
    })
    expect(of(calls, 'POST', '/api/files')).toHaveLength(1)
    expect(of(calls, 'PUT', 'seed-0')[0].body.data.attachments).toEqual([...nine, fid(1)])
    expect(await screen.findByText('A note can have at most 10 attachments.')).toBeTruthy()
    let again: Note | null = {} as Note
    await act(async () => {
      again = await v.result.current.addFiles(v.result.current.notes[0], [png('3.png')])
    })
    expect(again).toBeNull()
    expect(of(calls, 'POST', '/api/files')).toHaveLength(1)
  })

  it('removeFile PUTs without the id, then deletes the file', async () => {
    const { calls } = fakeApi({ seed: [{ date: TODAY, data: { kind: 'text', title: 'a', attachments: [fid(1), fid(2)] } }] })
    const v = mount()
    await ready(v)
    await act(async () => {
      await v.result.current.removeFile(v.result.current.notes[0], fid(1))
    })
    expect(of(calls, 'PUT', 'seed-0')[0].body.data.attachments).toEqual([fid(2)])
    expect(of(calls, 'DELETE', `/api/files/${fid(1)}`)).toHaveLength(1)
    expect(calls.findIndex((c) => c.method === 'PUT')).toBeLessThan(calls.findIndex((c) => c.method === 'DELETE'))
  })

  it('skips an unsupported file type with a toast and no upload', async () => {
    const { calls } = fakeApi()
    const v = mount()
    await ready(v)
    await act(async () => {
      await v.result.current.create({ kind: 'text', body: 'x' }, [new File(['x'], 'a.txt', { type: 'text/plain' })])
    })
    expect(of(calls, 'POST', '/api/files')).toHaveLength(0)
    expect(of(calls, 'POST', '/records/note')[0].body.data.attachments).toBeUndefined()
    expect(await screen.findByText('Only photos (JPG, PNG, WebP) and PDFs can be attached.')).toBeTruthy()
  })

  it('fileUrl downloads with the Bearer token once, then caches, and revokes on unmount', async () => {
    const { calls } = fakeApi()
    const create = vi.fn(() => 'blob:one')
    const revoke = vi.fn()
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke }))
    const v = mount()
    await ready(v)
    let a: string | null = null
    let b: string | null = null
    await act(async () => {
      a = await v.result.current.fileUrl(fid(1))
      b = await v.result.current.fileUrl(fid(1))
    })
    expect(a).toBe('blob:one')
    expect(b).toBe('blob:one')
    const gets = calls.filter((c) => c.method === 'GET' && c.url === `/api/files/${fid(1)}`)
    expect(gets).toHaveLength(1)
    expect(gets[0].headers.Authorization).toBe('Bearer tok')
    v.unmount()
    expect(revoke).toHaveBeenCalledWith('blob:one')
  })
})
