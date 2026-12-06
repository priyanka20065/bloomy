/** /buddy/remember-this interactions: create, edit, toggles, search, delete, verbatim text, context notice, reactions. */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { App } from '../App'
import { ToastProvider } from '../components/ui/Toast'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { BunnyBusProvider, createReactionBus, type ReactionBus } from '../lib/bunny/reactionBus'
import { MEMORY_CONTEXT_CHECKBOX, MEMORY_CONTEXT_NOTICE, MEMORY_CONTEXT_NOTICE_TITLE } from '../lib/companionCopy'
import { MEMORY_ACTION_ERRORS, MEMORY_CREATED_REACTION_LINE } from '../lib/hooks/useMemories'
import { REMEMBER_ANNOUNCEMENTS } from '../pages/RememberThis'

const user: User = { id: 'u1', email: 'a@b.c', name: 'Ana', profile: { onboardingCompleted: true } }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

type Handler = (init?: RequestInit, url?: string) => Response | Promise<Response>
interface Call { key: string; body: unknown }

let routes: Record<string, Handler> = {}
let calls: Call[] = []
let tick = 0
let react: MockInstance<ReactionBus['react']>

const fetchFake = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = requestUrl(input)
  if (url.startsWith('/api/me')) return json(user)
  const path = url.split('?')[0]
  const method = init?.method ?? 'GET'
  calls.push({ key: `${method} ${path}`, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined })
  const handler = routes[`${method} ${path}`] ?? (method === 'GET' ? undefined : routes[method])
  return handler ? handler(init, path) : json([])
})

const callsTo = (key: string) => calls.filter((c) => c.key === key)
const later = () => new Date(Date.UTC(2025, 0, 1, 0, 0, ++tick)).toISOString()

const row = (id: string, text: string, updatedAt: string, data: Record<string, unknown> = {}) => ({
  id, type: 'memory', clientId: null, date: null, createdAt: updatedAt, updatedAt,
  data: { text, pinned: false, archived: false, useAsContext: false, ...data },
})

const createMemory: Handler = (init) => {
  const body = JSON.parse(String(init?.body)) as { clientId: string; data: unknown }
  const now = later()
  return json({ id: 'm-new', type: 'memory', clientId: body.clientId, date: null, data: body.data, createdAt: now, updatedAt: now })
}

/** Echoes an update with a newer updatedAt, as the Record API does. */
const updateMemory: Handler = (init, path) => {
  const body = JSON.parse(String(init?.body)) as { date: string | null; data: unknown }
  const now = later()
  return json({ id: path!.split('/').pop(), type: 'memory', clientId: null, date: body.date, data: body.data, createdAt: now, updatedAt: now })
}

function renderRemember() {
  localStorage.setItem(TOKEN_KEY, 'test-token')
  localStorage.setItem(USER_KEY, JSON.stringify(user))
  const bus = createReactionBus()
  react = vi.spyOn(bus, 'react').mockReturnValue(1)
  render(
    <MemoryRouter initialEntries={[{ pathname: '/splash', state: { from: '/buddy/remember-this' } }]}>
      <AuthProvider>
        <ToastProvider>
          <BunnyBusProvider bus={bus}>
            <App />
          </BunnyBusProvider>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Skip' }))
}

/** Renders the page with the given rows and waits for the list; reaction spy history starts clean. */
async function loaded(rows: unknown[]) {
  routes['GET /api/records/memory'] = () => json(rows)
  renderRemember()
  const active = await screen.findByRole('region', { name: 'Your memories' })
  react.mockClear()
  return active
}

const memoryIds = (container: HTMLElement) =>
  within(container).queryAllByRole('article').map((card) => card.getAttribute('data-memory-id'))
const cardOf = (id: string) => document.querySelector<HTMLElement>(`[data-memory-id="${id}"]`)!
const lastBody = (key: string) => callsTo(key).at(-1)?.body as { data: Record<string, unknown> }

describe('Remember This interactions', () => {
  beforeEach(() => {
    routes = { 'GET /api/records/memory': () => json([]), 'POST /api/records/memory': createMemory, PUT: updateMemory, DELETE: () => new Response(null, { status: 204 }) }
    calls = []
    tick = 0
    vi.stubGlobal('fetch', fetchFake)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    fetchFake.mockClear()
  })

  // Requirements 7.1, 17.3, 17.6: an explicit save posts the canonical draft and Bunny reacts once without the text.
  it('creates with category, tags and context, then reacts once with a fixed line', async () => {
    renderRemember()
    await screen.findByText('No memories yet')
    react.mockClear()

    fireEvent.click(screen.getByRole('button', { name: 'Add a memory' }))
    const dialog = await screen.findByRole('dialog', { name: 'New memory' })
    expect(within(dialog).getByLabelText(MEMORY_CONTEXT_CHECKBOX)).not.toBeChecked()
    expect(callsTo('POST /api/records/memory')).toHaveLength(0)
    fireEvent.change(within(dialog).getByLabelText('What should Bloomly remember?'), { target: { value: '  Walks after lunch  ' } })
    fireEvent.change(within(dialog).getByLabelText('Category'), { target: { value: 'routine' } })
    fireEvent.change(within(dialog).getByLabelText('Tags'), { target: { value: 'Health, walk, health , ' } })
    fireEvent.click(within(dialog).getByLabelText(MEMORY_CONTEXT_CHECKBOX))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save memory' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(callsTo('POST /api/records/memory').map((c) => c.body)).toEqual([{
      clientId: expect.any(String),
      data: { text: 'Walks after lunch', category: 'routine', tags: ['Health', 'walk'], pinned: false, archived: false, useAsContext: true },
    }])
    const card = cardOf('m-new')
    expect(card).toHaveTextContent('Used as context')
    expect(card).toHaveTextContent('#Health')
    expect(react).toHaveBeenCalledTimes(1)
    expect(react).toHaveBeenCalledWith('motivational', { line: MEMORY_CREATED_REACTION_LINE })
    expect(JSON.stringify(react.mock.calls)).not.toMatch(/Walks|Health|walk/)
  })

  // Requirement 7.2: edit sends a PUT with the changed text and no reaction.
  it('edits a memory with a PUT and no reaction', async () => {
    await loaded([row('m1', 'Old text', '2024-01-01T00:00:00Z', { category: 'fact', tags: ['x'] })])

    fireEvent.click(screen.getByRole('button', { name: 'Edit memory: Old text' }))
    const dialog = await screen.findByRole('dialog', { name: 'Edit memory' })
    const field = within(dialog).getByLabelText('What should Bloomly remember?')
    expect(field).toHaveValue('Old text')
    fireEvent.change(field, { target: { value: 'New text' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save memory' }))

    await waitFor(() => expect(cardOf('m1')).toHaveTextContent('New text'))
    expect(callsTo('PUT /api/records/memory/m1').map((c) => c.body)).toEqual([{
      date: null, data: { text: 'New text', category: 'fact', tags: ['x'], pinned: false, archived: false, useAsContext: false },
    }])
    expect(await screen.findByText(REMEMBER_ANNOUNCEMENTS.updated)).toBeInTheDocument()
    expect(react).not.toHaveBeenCalled()
  })

  // Requirements 7.2, 7.3, 7.5: each toggle PUTs one flipped flag; text states and ordering follow.
  it('pins, toggles context, archives and restores with text states and ordering', async () => {
    const active = await loaded([row('a', 'Alpha note', '2024-03-01T00:00:00Z'), row('b', 'Beta note', '2024-01-01T00:00:00Z')])
    expect(memoryIds(active)).toEqual(['a', 'b'])

    fireEvent.click(screen.getByRole('button', { name: 'Pin memory: Beta note' }))
    await waitFor(() => expect(cardOf('b')).toHaveTextContent('Pinned'))
    expect(lastBody('PUT /api/records/memory/b').data).toMatchObject({ pinned: true, archived: false, useAsContext: false })
    expect(memoryIds(active)).toEqual(['b', 'a'])
    expect(screen.getByRole('button', { name: 'Pin memory: Beta note' })).toHaveAttribute('aria-pressed', 'true')

    expect(cardOf('a')).toHaveTextContent('Not used as context')
    fireEvent.click(screen.getByRole('button', { name: 'Use as context for Bunny: Alpha note' }))
    await waitFor(() => expect(cardOf('a')).not.toHaveTextContent('Not used as context'))
    expect(cardOf('a')).toHaveTextContent('Used as context')
    expect(lastBody('PUT /api/records/memory/a').data).toMatchObject({ useAsContext: true, pinned: false, archived: false })

    fireEvent.click(screen.getByRole('button', { name: 'Archive memory: Alpha note' }))
    await waitFor(() => expect(memoryIds(active)).toEqual(['b']))
    expect(lastBody('PUT /api/records/memory/a').data).toMatchObject({ archived: true, useAsContext: true })
    const archived = screen.getByRole('region', { name: 'Archived memories' })
    fireEvent.click(within(archived).getByRole('button', { name: 'Archived (1)' }))
    expect(cardOf('a')).toHaveTextContent('Archived')

    fireEvent.click(within(archived).getByRole('button', { name: 'Restore memory: Alpha note' }))
    await waitFor(() => expect(memoryIds(active)).toEqual(['b', 'a']))
    expect(lastBody('PUT /api/records/memory/a').data).toMatchObject({ archived: false })
    expect(cardOf('a')).not.toHaveTextContent('Archived')
    expect(callsTo('PUT /api/records/memory/a')).toHaveLength(3)
    expect(react).not.toHaveBeenCalled()
  })

  // Requirement 7.4: search matches text and tags case-insensitively, never archived memories, and announces the count.
  it('searches text and tags case-insensitively and announces the result count', async () => {
    const active = await loaded([
      row('m1', 'Morning WALKS help', '2024-03-01T00:00:00Z', { tags: ['health'] }),
      row('m2', 'Drink water', '2024-02-01T00:00:00Z', { tags: ['Walking'] }),
      row('m3', 'Archived walk', '2024-04-01T00:00:00Z', { archived: true }),
      row('m4', 'Read books', '2024-01-01T00:00:00Z'),
    ])
    const search = screen.getByRole('searchbox', { name: 'Search memories' })

    fireEvent.change(search, { target: { value: 'walk' } })
    expect(memoryIds(active)).toEqual(['m1', 'm2'])
    expect(screen.getByText('2 memories match')).toBeInTheDocument()

    fireEvent.change(search, { target: { value: 'HEALTH' } })
    expect(memoryIds(active)).toEqual(['m1'])
    expect(screen.getByText('1 memory matches')).toBeInTheDocument()

    fireEvent.change(search, { target: { value: 'archived' } })
    expect(memoryIds(active)).toEqual([])
    expect(screen.getByText('No memories match your search.')).toBeInTheDocument()
    expect(screen.getByText('0 memories match')).toBeInTheDocument()
  })

  // Requirement 7.6: deletion needs explicit confirmation; Keep sends nothing.
  it('confirms before deleting and returns focus sensibly', async () => {
    const active = await loaded([row('m1', 'Delete me', '2024-02-01T00:00:00Z'), row('m2', 'Keep me', '2024-01-01T00:00:00Z')])
    const opener = screen.getByRole('button', { name: 'Delete memory: Delete me' })

    opener.focus()
    fireEvent.click(opener)
    let dialog = await screen.findByRole('alertdialog', { name: 'Delete this memory?' })
    expect(within(dialog).getByRole('button', { name: 'Keep memory' })).toHaveFocus()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep memory' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(opener).toHaveFocus()
    expect(calls.filter((c) => c.key.startsWith('DELETE'))).toHaveLength(0)

    fireEvent.click(opener)
    dialog = await screen.findByRole('alertdialog', { name: 'Delete this memory?' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete memory' }))
    await waitFor(() => expect(memoryIds(active)).toEqual(['m2']))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(calls.filter((c) => c.key.startsWith('DELETE')).map((c) => c.key)).toEqual(['DELETE /api/records/memory/m1'])
    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: 'Remember This' })).toHaveFocus())
    expect(await screen.findByText(REMEMBER_ANNOUNCEMENTS.deleted)).toBeInTheDocument()
    expect(react).not.toHaveBeenCalled()
  })

  // Requirement 7.7: memory text is shown verbatim as text, never as markup.
  it('renders memory text verbatim without creating elements', async () => {
    const text = 'Line one\n\n   indented <b>x</b> & <img src=x onerror=alert(1)>'
    await loaded([row('m1', text, '2024-01-01T00:00:00Z')])
    const card = cardOf('m1')
    const paragraph = within(card).getByText((_, element) => element?.tagName === 'P' && element.textContent === text)
    expect(paragraph.childElementCount).toBe(0)
    expect(card.querySelector('b, img')).toBeNull()
  })

  // Requirements 7.8, 16.4, 17.5: the context rule is stated; failures are quiet, retryable, and never react.
  it('states the context rule and retries a failed toggle without any reaction', async () => {
    let puts = 0
    routes.PUT = (init, path) => (++puts === 1 ? json({ error: 'Server error' }, 500) : updateMemory(init, path))
    routes['POST /api/records/memory'] = () => json({ error: 'Server error' }, 500)
    await loaded([row('m1', 'Tea at night', '2024-01-01T00:00:00Z')])

    const notice = screen.getByRole('complementary', { name: MEMORY_CONTEXT_NOTICE_TITLE })
    expect(within(notice).getByText(MEMORY_CONTEXT_NOTICE)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Use as context for Bunny: Tea at night' }))
    expect((await screen.findAllByText(MEMORY_ACTION_ERRORS.context)).length).toBeGreaterThan(0)
    expect(cardOf('m1')).toHaveTextContent('Not used as context')

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(cardOf('m1')).not.toHaveTextContent('Not used as context'))
    expect(callsTo('PUT /api/records/memory/m1').map((c) => (c.body as { data: { useAsContext: boolean } }).data.useAsContext)).toEqual([true, true])
    expect(screen.queryByText(MEMORY_ACTION_ERRORS.context)).not.toBeInTheDocument()
    expect(await screen.findByText(REMEMBER_ANNOUNCEMENTS.retried)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Add a memory' }))
    const dialog = await screen.findByRole('dialog', { name: 'New memory' })
    fireEvent.change(within(dialog).getByLabelText('What should Bloomly remember?'), { target: { value: 'Will fail' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save memory' }))
    expect(await within(dialog).findByText(MEMORY_ACTION_ERRORS.create)).toBeInTheDocument()
    expect(react).not.toHaveBeenCalled()
  })
})
