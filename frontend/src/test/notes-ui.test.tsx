import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/ui/Toast'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { todayISO } from '../lib/dates'
import { Notes } from '../pages/Notes'

const TODAY = todayISO()
const fid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
interface Rec { id: string; type: string; clientId: string | null; date: string | null; data: Record<string, unknown>; createdAt: string; updatedAt: string }
interface Call { method: string; url: string; body: any }
type Seed = { data: Record<string, unknown> }

/** Stateful in-memory fake of the records and files APIs. */
function fakeApi(opts: { seed?: Seed[]; files?: { id: string; name: string; type: string }[]; failFirstGet?: boolean } = {}) {
  const calls: Call[] = []
  let failGet = !!opts.failFirstGet
  const store: Rec[] = (opts.seed ?? []).map((r, i) => ({ ...r, type: 'note', date: TODAY, id: `seed-${i}`, clientId: null, createdAt: '2025-01-01', updatedAt: '' }))
  const fileStore: any[] = (opts.files ?? []).map((f) => ({ id: f.id, purpose: 'note', contentType: f.type, sizeBytes: 3, originalName: f.name, createdAt: '' }))
  let n = 0
  let nf = 100
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const isForm = init?.body instanceof FormData
    const body = init?.body && !isForm ? JSON.parse(String(init.body)) : isForm ? init!.body : null
    calls.push({ method, url, body })
    if (url.startsWith('/api/files')) {
      const id = /^\/api\/files\/([^?]+)/.exec(url)?.[1]
      if (method === 'POST') {
        const file = (body as FormData).get('file') as File
        const meta = { id: fid(++nf), purpose: 'note', contentType: file.type, sizeBytes: file.size, originalName: file.name, createdAt: '' }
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
    if (method === 'GET') {
      if (failGet) {
        failGet = false
        return json({ error: 'down' }, 500)
      }
      return json(store.filter((r) => r.type === type))
    }
    if (method === 'DELETE') {
      store.splice(store.findIndex((r) => r.id === id), 1)
      return new Response(null, { status: 204 })
    }
    if (method === 'PUT') {
      const r = store.find((x) => x.id === id)!
      r.data = body.data
      return json(r)
    }
    const rec: Rec = { id: `new-${++n}`, type, clientId: body.clientId ?? null, date: body.date ?? null, data: body.data, createdAt: '2025-06-01', updatedAt: '' }
    store.push(rec)
    return json(rec)
  })
  vi.stubGlobal('fetch', fn)
  return { calls, store, fileStore }
}

async function mount() {
  localStorage.setItem('bloomly.token', 'tok')
  localStorage.setItem('bloomly.user', JSON.stringify({ id: '1', email: 'e@b.co', name: 'Elena Rose', profile: { onboardingCompleted: true } }))
  const user = userEvent.setup()
  render(
    <MemoryRouter>
      <AuthProvider>
        <ToastProvider>
          <BunnyBusProvider bus={createReactionBus()}>
            <Notes />
          </BunnyBusProvider>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
  await waitFor(() => expect(screen.queryByRole('status', { name: 'Loading your notes' })).toBeNull())
  return user
}
const of = (calls: Call[], method: string, part: string) => calls.filter((c) => c.method === method && c.url.includes(part))
const dialog = () => screen.getByRole('dialog')

beforeEach(() => {
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('Notes page', () => {
  it('shows the empty state and opens the editor from its action', async () => {
    fakeApi()
    const user = await mount()
    expect(screen.getByText('No notes yet')).toBeTruthy()
    expect(screen.getByText('Write down a thought, a list or something to remember.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Write your first note' }))
    expect(dialog().getAttribute('aria-modal')).toBe('true')
  })

  it('creates a text note with the exact POST data', async () => {
    const { calls } = fakeApi()
    const user = await mount()
    await user.click(screen.getByRole('button', { name: 'New note' }))
    const d = within(dialog())
    await user.type(d.getByLabelText('Title'), 'Groceries')
    await user.type(d.getByLabelText('Note'), 'Milk and tea')
    await user.click(d.getByRole('radio', { name: 'Peach' }))
    await user.type(d.getByLabelText('Add a tag'), 'Self Care')
    await user.click(d.getByRole('button', { name: 'Add' }))
    await user.click(d.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const post = of(calls, 'POST', '/records/note')
    expect(post).toHaveLength(1)
    expect(post[0].body.data).toEqual({ kind: 'text', title: 'Groceries', body: 'Milk and tea', color: 'peach', tags: ['self-care'] })
    expect(screen.getByText('Milk and tea')).toBeTruthy()
  })

  it('creates a checklist note; Enter in "Add an item" adds without saving', async () => {
    const { calls } = fakeApi()
    const user = await mount()
    await user.click(screen.getByRole('button', { name: 'New checklist' }))
    const d = within(dialog())
    await user.type(d.getByLabelText('Add an item'), 'Eggs{Enter}')
    await user.type(d.getByLabelText('Add an item'), 'Tea{Enter}')
    expect((d.getByLabelText('Item 1') as HTMLInputElement).value).toBe('Eggs')
    expect(of(calls, 'POST', '/records/note')).toHaveLength(0)
    await user.click(d.getByRole('button', { name: 'Remove item 2' }))
    await user.type(d.getByLabelText('Add an item'), 'Bread')
    await user.click(d.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(of(calls, 'POST', '/records/note')[0].body.data).toEqual({ kind: 'checklist', items: [{ text: 'Eggs' }, { text: 'Bread' }], color: 'cream' })
  })

  it('converts text to a checklist and back', async () => {
    fakeApi()
    const user = await mount()
    await user.click(screen.getByRole('button', { name: 'New note' }))
    const d = within(dialog())
    await user.type(d.getByLabelText('Note'), 'one{Enter}two')
    await user.click(d.getByRole('button', { name: 'Checklist' }))
    expect((d.getByLabelText('Item 2') as HTMLInputElement).value).toBe('two')
    await user.click(d.getByRole('button', { name: 'Text' }))
    expect((d.getByLabelText('Note') as HTMLTextAreaElement).value).toBe('one\ntwo')
  })

  it('toggling a checklist item on a card sends a PUT', async () => {
    const { calls } = fakeApi({ seed: [{ data: { kind: 'checklist', title: 'Shop', items: [{ text: 'Eggs' }, { text: 'Tea', done: true }] } }] })
    const user = await mount()
    expect(screen.getByText('1/2 done')).toBeTruthy()
    await user.click(screen.getByRole('checkbox', { name: 'Eggs' }))
    await waitFor(() => expect(of(calls, 'PUT', 'seed-0')).toHaveLength(1))
    expect(of(calls, 'PUT', 'seed-0')[0].body.data.items).toEqual([{ text: 'Eggs', done: true }, { text: 'Tea', done: true }])
    expect(await screen.findByText('2/2 done')).toBeTruthy()
  })

  it('shows "+N more" for long checklists', async () => {
    fakeApi({ seed: [{ data: { kind: 'checklist', title: 'Long', items: Array.from({ length: 7 }, (_, i) => ({ text: `task ${i}` })) } }] })
    await mount()
    expect(screen.getAllByRole('checkbox')).toHaveLength(5)
    expect(screen.getByText('+2 more')).toBeTruthy()
  })

  it('pinning moves a note into the Pinned section', async () => {
    const { calls } = fakeApi({ seed: [{ data: { kind: 'text', title: 'Alpha', body: 'a' } }, { data: { kind: 'text', title: 'Beta', body: 'b' } }] })
    const user = await mount()
    expect(screen.queryByText('Pinned')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Pin Beta' }))
    const pinned = await screen.findByRole('region', { name: 'Pinned' })
    expect(within(pinned).getByText('Beta')).toBeTruthy()
    expect(within(screen.getByRole('region', { name: 'Others' })).getByText('Alpha')).toBeTruthy()
    expect(of(calls, 'PUT', 'seed-1')[0].body.data.pinned).toBe(true)
    expect(screen.getByRole('button', { name: 'Unpin Beta' })).toBeTruthy()
  })

  it('searches notes and shows a message when nothing matches', async () => {
    fakeApi({ seed: [{ data: { kind: 'text', title: 'Alpha', body: 'milk' } }, { data: { kind: 'text', title: 'Beta', body: 'tea' } }] })
    const user = await mount()
    await user.type(screen.getByLabelText('Search notes'), 'milk')
    expect(screen.getByText('Alpha')).toBeTruthy()
    expect(screen.queryByText('Beta')).toBeNull()
    await user.clear(screen.getByLabelText('Search notes'))
    await user.type(screen.getByLabelText('Search notes'), 'zzz')
    expect(screen.getByText('No notes match your search.')).toBeTruthy()
  })

  it('filters by tag and clears the filter on a second tap', async () => {
    fakeApi({
      seed: [
        { data: { kind: 'text', title: 'Alpha', body: 'a', tags: ['work'] } },
        { data: { kind: 'text', title: 'Beta', body: 'b', tags: ['home'] } },
      ],
    })
    const user = await mount()
    const group = within(screen.getByRole('group', { name: 'Filter by tag' }))
    const chip = group.getByRole('button', { name: /work/i })
    await user.click(chip)
    expect(chip.getAttribute('aria-pressed')).toBe('true')
    expect(screen.queryByText('Beta')).toBeNull()
    expect(screen.getByText('Alpha')).toBeTruthy()
    await user.click(chip)
    expect(screen.getByText('Beta')).toBeTruthy()
  })

  it('archives a note, finds it in the Archive tab and unarchives it', async () => {
    const { calls } = fakeApi({ seed: [{ data: { kind: 'text', title: 'Alpha', body: 'a' } }] })
    const user = await mount()
    await user.click(screen.getByRole('button', { name: 'Open Alpha' }))
    await user.click(within(dialog()).getByRole('button', { name: 'Archive' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(of(calls, 'PUT', 'seed-0')[0].body.data.archived).toBe(true)
    expect(screen.getByText('No notes yet')).toBeTruthy()
    await user.click(screen.getByRole('tab', { name: 'Archive' }))
    expect(screen.getByText('Alpha')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Open Alpha' }))
    await user.click(within(dialog()).getByRole('button', { name: 'Unarchive' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(of(calls, 'PUT', 'seed-0')[1].body.data.archived).toBeUndefined()
    expect(screen.getByText('Nothing archived')).toBeTruthy()
  })

  it('asks before deleting; "Keep it" does nothing, "Yes, delete" removes the note', async () => {
    const { calls } = fakeApi({ seed: [{ data: { kind: 'text', title: 'Alpha', body: 'a' } }] })
    const user = await mount()
    await user.click(screen.getByRole('button', { name: 'Open Alpha' }))
    await user.click(within(dialog()).getByRole('button', { name: 'Delete' }))
    expect(screen.getByText('Delete this note? Its attachments are deleted too.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Keep it' }))
    expect(of(calls, 'DELETE', '')).toHaveLength(0)
    await user.click(within(dialog()).getByRole('button', { name: 'Delete' }))
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(of(calls, 'DELETE', '/records/note/seed-0')).toHaveLength(1)
    expect(screen.queryByText('Alpha')).toBeNull()
  })

  it('uploads a PNG before the note POST and sends its id in attachments', async () => {
    const { calls } = fakeApi()
    const user = await mount()
    await user.click(screen.getByRole('button', { name: 'New note' }))
    const d = within(dialog())
    await user.type(d.getByLabelText('Note'), 'with photo')
    await user.upload(d.getByLabelText('Attach photos or PDFs'), new File(['x'], 'a.png', { type: 'image/png' }))
    expect(d.getByRole('button', { name: 'Remove attachment a.png' })).toBeTruthy()
    expect(of(calls, 'POST', '/api/files')).toHaveLength(0)
    await user.click(d.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const posts = calls.filter((c) => c.method === 'POST')
    expect(posts[0].url).toBe('/api/files')
    expect(posts[0].body.get('purpose')).toBe('note')
    expect(posts[1].url).toContain('/records/note')
    expect(posts[1].body.data.attachments).toEqual([fid(101)])
  })

  it('removes an attachment from an existing note: PUT without it, then DELETE the file', async () => {
    const { calls } = fakeApi({
      seed: [{ data: { kind: 'text', title: 'Pic', body: 'x', attachments: [fid(1), fid(2)] } }],
      files: [
        { id: fid(1), name: 'a.png', type: 'image/png' },
        { id: fid(2), name: 'b.pdf', type: 'application/pdf' },
      ],
    })
    const user = await mount()
    expect(await screen.findByAltText('a.png')).toBeTruthy()
    expect(screen.getByLabelText('2 attachments')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Open Pic' }))
    const d = within(dialog())
    const link = await d.findByRole('link', { name: 'Open b.pdf' })
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toContain('noopener')
    await user.click(d.getByRole('button', { name: 'Remove attachment a.png' }))
    await user.click(screen.getByRole('button', { name: 'Yes, remove' }))
    await waitFor(() => expect(of(calls, 'DELETE', `/api/files/${fid(1)}`)).toHaveLength(1))
    expect(of(calls, 'PUT', 'seed-0')[0].body.data.attachments).toEqual([fid(2)])
    expect(calls.findIndex((c) => c.method === 'PUT')).toBeLessThan(calls.findIndex((c) => c.method === 'DELETE'))
  })

  it('shows a validation error inline and sends nothing', async () => {
    const { calls } = fakeApi()
    const user = await mount()
    await user.click(screen.getByRole('button', { name: 'New note' }))
    await user.click(within(dialog()).getByRole('button', { name: 'Save' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Add a title, some text or a checklist item')
    expect(of(calls, 'POST', '/records/note')).toHaveLength(0)
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('asks before discarding changes, closes freely without changes, and returns focus', async () => {
    fakeApi()
    const user = await mount()
    const opener = screen.getByRole('button', { name: 'New note' })
    await user.click(opener)
    await user.click(within(dialog()).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
    await user.click(opener)
    await user.type(within(dialog()).getByLabelText('Title'), 'Draft')
    await user.keyboard('{Escape}')
    expect(screen.getByText('Discard your changes?')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Keep editing' }))
    expect((within(dialog()).getByLabelText('Title') as HTMLInputElement).value).toBe('Draft')
    await user.click(within(dialog()).getByRole('button', { name: 'Cancel' }))
    await user.click(screen.getByRole('button', { name: 'Discard' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows an error with retry when loading fails', async () => {
    fakeApi({ failFirstGet: true, seed: [{ data: { kind: 'text', title: 'Alpha', body: 'a' } }] })
    const user = await mount()
    expect(screen.getByRole('alert').textContent).toContain('We could not load your notes.')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Alpha')).toBeTruthy()
  })
})
