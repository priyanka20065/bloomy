/** /buddy/remember-this page composition: loading, empty, populated ordering, create, and error states. */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { ToastProvider } from '../components/ui/Toast'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { MEMORIES_LOAD_ERROR, MEMORY_ACTION_ERRORS } from '../lib/hooks/useMemories'
import { REMEMBER_ANNOUNCEMENTS } from '../pages/RememberThis'

const user: User = { id: 'u1', email: 'a@b.c', name: 'Ana', profile: { onboardingCompleted: true } }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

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

const row = (id: string, text: string, updatedAt: string, flags: { pinned?: boolean; archived?: boolean } = {}) => ({
  id, type: 'memory', clientId: null, date: null, createdAt: updatedAt, updatedAt,
  data: { text, pinned: flags.pinned ?? false, archived: flags.archived ?? false, useAsContext: false },
})

/** Echoes a created memory back as a RecordView, as the Record API does. */
const createMemory: Handler = (init) => {
  const body = JSON.parse(String(init?.body)) as { clientId: string; data: unknown }
  const now = new Date().toISOString()
  return json({ id: 'm-new', type: 'memory', clientId: body.clientId, date: null, data: body.data, createdAt: now, updatedAt: now })
}

function renderRemember() {
  localStorage.setItem(TOKEN_KEY, 'test-token')
  localStorage.setItem(USER_KEY, JSON.stringify(user))
  render(
    <MemoryRouter initialEntries={[{ pathname: '/splash', state: { from: '/buddy/remember-this' } }]}>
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

const memoryIds = (container: HTMLElement) =>
  within(container).queryAllByRole('article').map((card) => card.getAttribute('data-memory-id'))

async function addMemory(text: string) {
  fireEvent.click(await screen.findByRole('button', { name: 'Add a memory' }))
  const dialog = await screen.findByRole('dialog')
  fireEvent.change(within(dialog).getByLabelText('What should Bloomly remember?'), { target: { value: text } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save memory' }))
  return dialog
}

describe('Remember This page', () => {
  beforeEach(() => {
    routes = { 'GET /api/records/memory': () => json([]), 'POST /api/records/memory': createMemory }
    calls = []
    vi.stubGlobal('fetch', fetchFake)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    fetchFake.mockClear()
  })

  // Requirement 16.2: a distinct loading state, then the empty state.
  it('shows loading, then the empty state', async () => {
    const list = gate()
    routes['GET /api/records/memory'] = async () => {
      await list.opened
      return json([])
    }
    renderRemember()

    expect(await screen.findByRole('status', { name: 'Loading your memories' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Remember This' })).toBeInTheDocument()
    list.open()

    expect(await screen.findByText('No memories yet')).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: 'Loading your memories' })).not.toBeInTheDocument()
    expect(screen.getByRole('complementary', { name: 'What Bunny can see' })).toBeInTheDocument()
  })

  // Requirements 7.5, 16.2: pinned first, then newest update; archived memories sit in their own list.
  it('orders pinned memories first and keeps archived ones separate', async () => {
    routes['GET /api/records/memory'] = () => json([
      row('old', 'Old note', '2024-01-01T00:00:00Z'),
      row('pin', 'Pinned note', '2023-06-01T00:00:00Z', { pinned: true }),
      row('arch', 'Archived note', '2024-05-01T00:00:00Z', { archived: true }),
      row('new', 'New note', '2024-03-01T00:00:00Z'),
    ])
    renderRemember()

    const active = await screen.findByRole('region', { name: 'Your memories' })
    await waitFor(() => expect(memoryIds(active)).toEqual(['pin', 'new', 'old']))

    const archived = screen.getByRole('region', { name: 'Archived memories' })
    expect(memoryIds(archived)).toEqual([])
    fireEvent.click(within(archived).getByRole('button', { name: 'Archived (1)' }))
    expect(memoryIds(archived)).toEqual(['arch'])
  })

  // Requirements 7.1, 7.4: Save posts the memory; the card appears and the outcome is announced without the text.
  it('creates a memory and shows its card', async () => {
    renderRemember()
    await screen.findByText('No memories yet')

    await addMemory('Morning walks help')
    const active = await screen.findByRole('region', { name: 'Your memories' })
    expect(within(active).getByText('Morning walks help')).toBeInTheDocument()
    expect(callsTo('POST /api/records/memory')).toHaveLength(1)
    expect(callsTo('POST /api/records/memory')[0].body).toMatchObject({ data: { text: 'Morning walks help', useAsContext: false } })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(await screen.findByText(REMEMBER_ANNOUNCEMENTS.created)).toBeInTheDocument()
  })

  // Requirement 16.2: a failed list shows the load error; Try again reloads it.
  it('shows the load error and reloads with Try again', async () => {
    let lists = 0
    routes['GET /api/records/memory'] = () => {
      lists += 1
      return lists === 1 ? json({ error: 'Server error' }, 500) : json([])
    }
    renderRemember()

    const alert = await screen.findByRole('alert')
    expect(within(alert).getByText(MEMORIES_LOAD_ERROR)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add a memory' })).not.toBeInTheDocument()

    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('No memories yet')).toBeInTheDocument()
    expect(callsTo('GET /api/records/memory')).toHaveLength(2)
  })

  // Requirements 16.4, 16.5: a failed create keeps the editor open with the draft and a retry reuses the client id.
  it('keeps the editor open with the draft when create fails', async () => {
    let attempts = 0
    routes['POST /api/records/memory'] = (init) => {
      attempts += 1
      return attempts === 1 ? json({ error: 'Server error' }, 500) : createMemory(init)
    }
    renderRemember()
    await screen.findByText('No memories yet')

    const dialog = await addMemory('Keep this text')
    expect(await within(dialog).findByText(MEMORY_ACTION_ERRORS.create)).toBeInTheDocument()
    expect(within(dialog).getByLabelText('What should Bloomly remember?')).toHaveValue('Keep this text')

    fireEvent.click(within(dialog).getByRole('button', { name: 'Try saving again' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    const active = await screen.findByRole('region', { name: 'Your memories' })
    expect(within(active).getByText('Keep this text')).toBeInTheDocument()
    const posts = callsTo('POST /api/records/memory').map((c) => (c.body as { clientId: string }).clientId)
    expect(posts).toHaveLength(2)
    expect(posts[1]).toBe(posts[0])
  })
})
