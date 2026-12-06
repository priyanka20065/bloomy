import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import { ToastProvider } from '../components/ui/Toast'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { todayISO } from '../lib/dates'
import { SUPPORT_NOTE } from '../lib/mood'
import { MoodJournal } from '../pages/MoodJournal'

const TODAY = todayISO()
interface Rec { id: string; type: string; clientId: string | null; date: string | null; data: Record<string, unknown>; createdAt: string; updatedAt: string }
interface Call { method: string; url: string; body: any }
type Seed = { type: string; date: string | null; data: Record<string, unknown> }

/** Stateful in-memory fake of the records API. `failReads.on` makes every list call return a 500. */
function fakeApi(opts: { seed?: Seed[] } = {}) {
  const calls: Call[] = []
  const failReads = { on: false }
  const store: Rec[] = (opts.seed ?? []).map((r, i) => ({ ...r, id: `seed-${i}`, clientId: null, createdAt: '2025-01-01', updatedAt: '' }))
  let n = 0
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : null
    calls.push({ method, url, body })
    if (url.startsWith('/api/me')) return json({ id: '1', email: 'e@b.co', name: 'Elena Rose', profile: { onboardingCompleted: true, ...(body ?? {}) } })
    const m = /\/api\/records\/([a-z_]+)(?:\/([^?]+))?(?:\?(.*))?/.exec(url)
    if (!m) return json({ error: 'nope' }, 404)
    const [, type, id, qs] = m
    if (method === 'GET') {
      if (failReads.on) return json({ error: 'Server is down' }, 500)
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
  return { calls, store, failReads }
}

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
            <MoodJournal />
          </BunnyBusProvider>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
  return { react }
}

const writes = (calls: Call[], type: string, method?: string) => calls.filter((c) => c.method !== 'GET' && c.url.includes(`/records/${type}`) && (!method || c.method === method))
const ready = () => screen.findByRole('button', { name: 'Save mood' })
const pick = (name: string) => userEvent.click(screen.getByRole('radio', { name }))
const save = () => userEvent.click(screen.getByRole('button', { name: 'Save mood' }))

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('Mood & Journal page', () => {
  it('saves one mood_log with the exact payload (source manual, HH:mm time, tags, note)', async () => {
    const { calls } = fakeApi()
    mount()
    await ready()
    await pick('Stressed')
    await pick('Intensity 4 of 5')
    await userEvent.click(screen.getByRole('button', { name: 'overwhelmed' }))
    await userEvent.type(screen.getByLabelText('Add your own'), 'Very Cozy!')
    await userEvent.click(screen.getByRole('button', { name: 'Add tag' }))
    await userEvent.type(screen.getByLabelText('Note (optional)'), '  busy day  ')
    await save()
    await waitFor(() => expect(writes(calls, 'mood_log', 'POST')).toHaveLength(1))
    const body = writes(calls, 'mood_log', 'POST')[0].body
    expect(body.date).toBe(TODAY)
    expect(body.data).toEqual({
      mood: 'stressed',
      intensity: 4,
      time: expect.stringMatching(/^([01]\d|2[0-3]):[0-5]\d$/),
      tags: ['overwhelmed', 'very-cozy'],
      note: 'busy day',
      source: 'manual',
    })
    // never a day-keyed id: many mood logs per day are allowed
    expect(String(body.clientId ?? '')).not.toContain(TODAY)
    expect(await screen.findByRole('list', { name: "Today's moods" })).toBeInTheDocument()
  })

  it('does not send anything until a mood is chosen', async () => {
    const { calls } = fakeApi()
    mount()
    await ready()
    expect(screen.getByText('Pick a mood to save.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save mood' })).toBeDisabled()
    await save()
    expect(writes(calls, 'mood_log')).toHaveLength(0)
  })

  it.each([
    ['Happy', 'happy', true],
    ['Calm', 'happy', true],
    ['Excited', 'excited', true],
    ['Sad', 'sad', true],
    ['Okay', null, false],
  ])('bunny reaction for %s is %s', async (label, state, hasLine) => {
    fakeApi()
    const { react } = mount()
    await ready()
    await pick(label)
    await save()
    if (state === null) {
      await waitFor(() => expect(screen.getByRole('list', { name: "Today's moods" })).toBeInTheDocument())
      expect(react).not.toHaveBeenCalled()
      return
    }
    await waitFor(() => expect(react).toHaveBeenCalledTimes(1))
    expect(react.mock.calls[0][0]).toBe(state)
    const opts = react.mock.calls[0][1] as { line?: string } | undefined
    expect(!!opts?.line).toBe(hasLine)
  })

  it('edits today\'s entry with PUT and deletes it only after the confirm', async () => {
    const { calls } = fakeApi({ seed: [{ type: 'mood_log', date: TODAY, data: { mood: 'sad', intensity: 2, time: '08:30', source: 'manual' } }] })
    mount()
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Sad entry' }))
    const form = screen.getByRole('button', { name: 'Save changes' }).closest('div[class*="flex-col"]')!.parentElement as HTMLElement
    await userEvent.click(within(form).getByRole('radio', { name: 'Calm' }))
    await userEvent.click(within(form).getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(writes(calls, 'mood_log', 'PUT')).toHaveLength(1))
    expect(writes(calls, 'mood_log', 'PUT')[0]).toMatchObject({
      url: expect.stringContaining('/seed-0'),
      body: { date: TODAY, data: { mood: 'calm', intensity: 2, time: '08:30', source: 'manual' } },
    })
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Calm entry' }))
    expect(writes(calls, 'mood_log', 'DELETE')).toHaveLength(0)
    await userEvent.click(screen.getByRole('button', { name: 'Keep it' }))
    expect(writes(calls, 'mood_log', 'DELETE')).toHaveLength(0)
    await userEvent.click(screen.getByRole('button', { name: 'Delete Calm entry' }))
    await userEvent.click(screen.getByRole('button', { name: 'Yes, delete' }))
    await waitFor(() => expect(writes(calls, 'mood_log', 'DELETE')).toHaveLength(1))
    expect(await screen.findByText('No moods yet today')).toBeInTheDocument()
  })

  it('journal: first save POSTs with clientId journal-<date>, the next save PUTs', async () => {
    const { calls } = fakeApi()
    mount()
    await ready()
    await userEvent.type(screen.getByLabelText('Title (optional)'), 'Slow day')
    await userEvent.type(screen.getByLabelText('What is on your mind?'), 'Rested a lot.')
    await userEvent.click(screen.getByRole('button', { name: 'Save journal' }))
    await waitFor(() => expect(writes(calls, 'journal_entry', 'POST')).toHaveLength(1))
    expect(writes(calls, 'journal_entry', 'POST')[0].body).toEqual({
      clientId: `journal-${TODAY}`,
      date: TODAY,
      data: { kind: 'journal', title: 'Slow day', text: 'Rested a lot.' },
    })
    await userEvent.type(screen.getByLabelText('What is on your mind?'), ' Read too.')
    await userEvent.click(screen.getByRole('button', { name: 'Save journal' }))
    await waitFor(() => expect(writes(calls, 'journal_entry', 'PUT')).toHaveLength(1))
    expect(writes(calls, 'journal_entry', 'PUT')[0].body.data).toEqual({ kind: 'journal', title: 'Slow day', text: 'Rested a lot. Read too.' })
    expect(writes(calls, 'journal_entry', 'POST')).toHaveLength(1)
  })

  it('an empty journal is not sent', async () => {
    const { calls } = fakeApi()
    mount()
    await ready()
    await userEvent.click(screen.getByRole('button', { name: 'Save journal' }))
    expect(await screen.findByText('Write a few words first')).toBeInTheDocument()
    expect(writes(calls, 'journal_entry')).toHaveLength(0)
  })

  it('gratitude: sends 1 to 5 trimmed items with clientId gratitude-<date>', async () => {
    const { calls } = fakeApi()
    mount()
    await ready()
    await userEvent.type(screen.getByLabelText('I am grateful for (1)'), '  Tea ')
    await userEvent.type(screen.getByLabelText('I am grateful for (3)'), 'Sunshine')
    await userEvent.click(screen.getByRole('button', { name: 'Add another' }))
    await userEvent.click(screen.getByRole('button', { name: 'Add another' }))
    expect(screen.getByLabelText('I am grateful for (5)')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add another' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Save gratitude' }))
    await waitFor(() => expect(writes(calls, 'journal_entry', 'POST')).toHaveLength(1))
    expect(writes(calls, 'journal_entry', 'POST')[0].body).toEqual({
      clientId: `gratitude-${TODAY}`,
      date: TODAY,
      data: { kind: 'gratitude', items: ['Tea', 'Sunshine'] },
    })
  })

  it('search finds a seeded entry and nothing otherwise', async () => {
    fakeApi({ seed: [{ type: 'journal_entry', date: '2025-03-02', data: { kind: 'journal', title: 'River', text: 'We walked by the river today.' } }] })
    mount()
    await ready()
    await userEvent.type(screen.getByLabelText('Search your entries'), 'RIVER')
    const results = await screen.findByRole('list', { name: 'Search results' })
    expect(within(results).getByText('We walked by the river today.')).toBeInTheDocument()
    await userEvent.clear(screen.getByLabelText('Search your entries'))
    await userEvent.type(screen.getByLabelText('Search your entries'), 'volcano')
    expect(await screen.findByText('Nothing found for that search.')).toBeInTheDocument()
  })

  it('calendar shows the dominant mood of a day and opens its journal', async () => {
    fakeApi({
      seed: [
        { type: 'mood_log', date: TODAY, data: { mood: 'sad', time: '08:00' } },
        { type: 'mood_log', date: TODAY, data: { mood: 'calm', time: '09:00' } },
        { type: 'mood_log', date: TODAY, data: { mood: 'calm', time: '10:00' } },
        { type: 'journal_entry', date: TODAY, data: { kind: 'journal', text: 'A quiet note.' } },
      ],
    })
    mount()
    const grid = await screen.findByRole('grid')
    const day = grid.querySelector<HTMLButtonElement>(`button[data-date="${TODAY}"]`)!
    expect(day).toHaveAttribute('data-mood', 'calm')
    expect(day.getAttribute('aria-label')).toContain('Mostly Calm')
    expect(day.getAttribute('aria-label')).toContain('Has a journal entry')
    await userEvent.click(day)
    const details = screen.getByRole('region', { name: /^Details for / })
    expect(within(details).getByText('A quiet note.')).toBeInTheDocument()
    await userEvent.click(within(details).getByRole('button', { name: 'Open in journal' }))
    expect(screen.getByLabelText('What is on your mind?')).toHaveValue('A quiet note.')
  })

  it('hides insights until there are enough days, and shows analytics for the data it has', async () => {
    fakeApi({
      seed: [
        { type: 'mood_log', date: TODAY, data: { mood: 'happy', intensity: 4, tags: ['proud'] } },
        { type: 'mood_log', date: TODAY, data: { mood: 'happy', intensity: 2, tags: ['proud'] } },
        { type: 'mood_log', date: TODAY, data: { mood: 'happy', tags: ['proud'] } },
      ],
    })
    mount()
    const analytics = await screen.findByRole('region', { name: 'Mood analytics' }).catch(() => screen.findByLabelText('Mood analytics'))
    expect(within(analytics).getByRole('list', { name: 'Mood distribution' })).toHaveTextContent('3 (100%)')
    expect(within(analytics).getByRole('list', { name: 'Top tags' })).toHaveTextContent('proud')
    expect(within(analytics).getByText('Log a few more days to see patterns.')).toBeInTheDocument()
    expect(within(analytics).queryByText(/Most of the moods you logged/)).not.toBeInTheDocument()
  })

  it('shows the support note with the exact wording', async () => {
    fakeApi()
    mount()
    await ready()
    expect(SUPPORT_NOTE).toBe('If things feel heavy, talking to someone you trust or a professional can help. If you are in danger, contact local emergency services.')
    expect(screen.getByText(SUPPORT_NOTE)).toBeInTheDocument()
  })

  it('shows a loading skeleton, then an error with retry that recovers', async () => {
    const { failReads } = fakeApi()
    failReads.on = true
    mount()
    expect(screen.getByRole('status', { name: 'Loading your mood journal' })).toBeInTheDocument()
    expect(await screen.findByText(/We could not load your mood journal/)).toBeInTheDocument()
    expect(screen.getByText(SUPPORT_NOTE)).toBeInTheDocument()
    failReads.on = false
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await ready()).toBeInTheDocument()
    expect(screen.queryByText(/We could not load your mood journal/)).not.toBeInTheDocument()
  })
})
