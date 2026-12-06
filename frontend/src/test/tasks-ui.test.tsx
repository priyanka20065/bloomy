import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import { ToastProvider } from '../components/ui/Toast'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { addDays, parseISO, toISO, todayISO } from '../lib/dates'
import userEvent from '@testing-library/user-event'
import { Tasks } from '../pages/Tasks'

const TODAY = todayISO()
const plus = (n: number) => toISO(addDays(parseISO(TODAY), n))
interface Rec { id: string; type: string; clientId: string | null; date: string | null; data: Record<string, unknown>; createdAt: string; updatedAt: string }
interface Call { method: string; url: string; body: any }
type Seed = { date: string | null; data: Record<string, unknown> }

function fakeApi(seed: Seed[] = []) {
  const calls: Call[] = []
  const store: Rec[] = seed.map((r, i) => ({ ...r, type: 'task', id: `seed-${i}`, clientId: null, createdAt: '2025-01-01', updatedAt: '' }))
  let n = 0
  let failGet = false
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      const body = init?.body ? JSON.parse(String(init.body)) : null
      calls.push({ method, url, body })
      if (url.startsWith('/api/me')) return json({ id: '1', email: 'e@b.co', name: 'Elena Rose', profile: { onboardingCompleted: true } })
      const m = /\/api\/records\/([a-z_]+)(?:\/([^?]+))?/.exec(url)
      if (!m) return json({ error: 'nope' }, 404)
      const [, type, id] = m
      if (method === 'GET' && failGet) return json({ error: 'boom' }, 500)
      if (method === 'GET') return json(store.filter((r) => r.type === type))
      if (method === 'DELETE') {
        store.splice(store.findIndex((r) => r.id === id), 1)
        return new Response(null, { status: 204 })
      }
      if (method === 'PUT') {
        const r = store.find((x) => x.id === id)!
        r.data = body.data
        r.date = body.date ?? null // like the server: null clears
        return json(r)
      }
      const rec: Rec = { id: `new-${++n}`, type, clientId: body.clientId ?? null, date: body.date ?? null, data: body.data, createdAt: '2025-06-01', updatedAt: '' }
      store.push(rec)
      return json(rec)
    }),
  )
  return { calls, store, fail: (v: boolean) => (failGet = v) }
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
            <Tasks />
          </BunnyBusProvider>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
  return { react, user: userEvent.setup() }
}
const writes = (calls: Call[], method?: string) => calls.filter((c) => c.method !== 'GET' && c.url.includes('/records/task') && (!method || c.method === method))
const ready = async () => screen.findByRole('textbox', { name: 'Add a task' })
const tab = (name: string) => screen.getByRole('tab', { name })
afterEach(() => vi.unstubAllGlobals())

describe('Tasks page', () => {
  it('quick add Today posts today\'s date and the title', async () => {
    const { calls } = fakeApi()
    const { user } = mount()
    await user.type(await ready(), 'Buy milk{Enter}')
    await screen.findByText('Buy milk')
    expect(writes(calls, 'POST')[0].body).toMatchObject({ date: TODAY, data: { title: 'Buy milk' } })
  })

  it('quick add with No date sends no date', async () => {
    const { calls } = fakeApi()
    const { user } = mount()
    await user.type(await ready(), 'Someday thing')
    await user.click(screen.getByRole('radio', { name: 'No date' }))
    await user.click(screen.getByRole('button', { name: 'Add' }))
    await waitFor(() => expect(writes(calls, 'POST')).toHaveLength(1))
    expect(writes(calls, 'POST')[0].body.date ?? null).toBeNull()
  })

  it('quick add Tomorrow and Pick a date', async () => {
    const { calls } = fakeApi()
    const { user } = mount()
    await user.type(await ready(), 'Call mum')
    await user.click(screen.getByRole('radio', { name: 'Tomorrow' }))
    await user.click(screen.getByRole('button', { name: 'Add' }))
    await waitFor(() => expect(writes(calls, 'POST')).toHaveLength(1))
    expect(writes(calls, 'POST')[0].body.date).toBe(plus(1))
    await user.type(screen.getByRole('textbox', { name: 'Add a task' }), 'Dentist')
    await user.click(screen.getByRole('radio', { name: 'Pick a date' }))
    fireEvent.change(screen.getByLabelText('Due date'), { target: { value: plus(3) } })
    await user.click(screen.getByRole('button', { name: 'Add' }))
    await waitFor(() => expect(writes(calls, 'POST')).toHaveLength(2))
    expect(writes(calls, 'POST')[1].body.date).toBe(plus(3))
  })

  it('a blank title shows an error and sends nothing', async () => {
    const { calls } = fakeApi()
    const { user } = mount()
    await ready()
    await user.click(screen.getByRole('button', { name: 'Add' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/name/i)
    expect(writes(calls)).toHaveLength(0)
  })

  it('shows the summary line and the all clear message', async () => {
    fakeApi([
      { date: TODAY, data: { title: 'A' } },
      { date: TODAY, data: { title: 'B' } },
      { date: plus(-2), data: { title: 'C' } },
      { date: plus(2), data: { title: 'D', repeat: 'daily', lastDoneOn: TODAY } },
    ])
    mount()
    expect(await screen.findByText('2 due today · 1 overdue · 1 done today')).toBeTruthy()
  })

  it('says all clear with nothing open', async () => {
    fakeApi()
    mount()
    expect(await screen.findByText('All clear. Enjoy the space.')).toBeTruthy()
  })

  it('complete then Undo restores the task', async () => {
    const { calls, store } = fakeApi([
      { date: TODAY, data: { title: 'Water plants' } },
      { date: TODAY, data: { title: 'Other' } },
    ])
    const { user } = mount()
    await user.click(await screen.findByRole('button', { name: 'Complete Water plants' }))
    await screen.findByText('Done: Water plants')
    expect(writes(calls, 'PUT')[0].body.data).toMatchObject({ done: true, doneOn: TODAY })
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(writes(calls, 'PUT')).toHaveLength(2))
    expect(writes(calls, 'PUT')[1].body.data.done).toBeUndefined()
    expect(store[0].date).toBe(TODAY)
    await screen.findByRole('button', { name: 'Complete Water plants' })
  })

  it('completing a weekly task moves it a week', async () => {
    const { calls } = fakeApi([{ date: TODAY, data: { title: 'Laundry', repeat: 'weekly' } }])
    const { user } = mount()
    await user.click(await screen.findByRole('button', { name: 'Complete Laundry' }))
    await waitFor(() => expect(writes(calls, 'PUT')).toHaveLength(1))
    expect(writes(calls, 'PUT')[0].body.date).toBe(plus(7))
    expect((await screen.findByText(/^Moved to /)).textContent).toMatch(/^Moved to /)
  })

  it('completing the last task due today celebrates', async () => {
    const { user, react } = mount_with([{ date: TODAY, data: { title: 'Only one' } }])
    await user.click(await screen.findByRole('button', { name: 'Complete Only one' }))
    await waitFor(() => expect(react).toHaveBeenCalledWith('celebrating', expect.anything()))
  })

  it('editor saves time, repeat, priority and a subtask', async () => {
    const { calls } = fakeApi([{ date: TODAY, data: { title: 'Water plants' } }])
    const { user } = mount()
    await user.click(await screen.findByRole('button', { name: 'Edit Water plants' }))
    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Time'), { target: { value: '09:30' } })
    await user.selectOptions(within(dialog).getByLabelText('Repeat'), 'weekly')
    await user.click(within(dialog).getByRole('radio', { name: 'High' }))
    await user.type(within(dialog).getByRole('textbox', { name: 'Add a subtask' }), 'Fill can{Enter}')
    expect(writes(calls)).toHaveLength(0)
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(writes(calls, 'PUT')).toHaveLength(1))
    expect(writes(calls, 'PUT')[0].body).toMatchObject({
      date: TODAY,
      data: { title: 'Water plants', dueTime: '09:30', repeat: 'weekly', priority: 'high', subtasks: [{ text: 'Fill can' }] },
    })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('repeat and time are disabled without a date', async () => {
    fakeApi([{ date: TODAY, data: { title: 'Water plants', repeat: 'daily', dueTime: '08:00' } }])
    const { user } = mount()
    await user.click(await screen.findByRole('button', { name: 'Edit Water plants' }))
    const dialog = screen.getByRole('dialog')
    expect((within(dialog).getByLabelText('Repeat') as HTMLSelectElement).disabled).toBe(false)
    await user.click(within(dialog).getByRole('button', { name: 'Clear date' }))
    expect((within(dialog).getByLabelText('Repeat') as HTMLSelectElement).disabled).toBe(true)
    expect((within(dialog).getByLabelText('Time') as HTMLInputElement).disabled).toBe(true)
    expect(within(dialog).getByText('Pick a date to repeat')).toBeTruthy()
  })

  it('More options opens the editor with the typed title; Escape closes', async () => {
    const { user } = mount_with([])
    await user.type(await ready(), 'Plan trip')
    await user.click(screen.getByRole('button', { name: 'More options' }))
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Plan trip')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('toggles a subtask in the editor', async () => {
    const { calls } = fakeApi([{ date: TODAY, data: { title: 'Pack', subtasks: [{ text: 'Socks' }, { text: 'Charger' }] } }])
    const { user } = mount()
    expect(await screen.findByText('0/2')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Edit Pack' }))
    await user.click(screen.getByRole('checkbox', { name: 'Subtask 1 done' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(writes(calls, 'PUT')).toHaveLength(1))
    expect(writes(calls, 'PUT')[0].body.data.subtasks).toEqual([{ text: 'Socks', done: true }, { text: 'Charger' }])
    expect(await screen.findByText('1/2')).toBeTruthy()
  })

  it('search, category and low-energy filters', async () => {
    fakeApi([
      { date: TODAY, data: { title: 'Pay rent', category: 'home', energy: 'low' } },
      { date: TODAY, data: { title: 'Run 5k', category: 'health', energy: 'high' } },
      { date: TODAY, data: { title: 'Read book', category: 'self_care', energy: 'low' } },
    ])
    const { user } = mount()
    await screen.findByText('Pay rent')
    await user.type(screen.getByRole('searchbox', { name: 'Search tasks' }), 'run')
    expect(screen.queryByText('Pay rent')).toBeNull()
    expect(screen.getByText('Run 5k')).toBeTruthy()
    await user.type(screen.getByRole('searchbox', { name: 'Search tasks' }), 'zzz')
    expect(screen.getByText('No tasks match your search.')).toBeTruthy()
    await user.clear(screen.getByRole('searchbox', { name: 'Search tasks' }))
    await user.selectOptions(screen.getByRole('combobox', { name: 'Category' }), 'Health')
    expect(screen.queryByText('Pay rent')).toBeNull()
    expect(screen.getByText('Run 5k')).toBeTruthy()
    await user.selectOptions(screen.getByRole('combobox', { name: 'Category' }), 'All categories')
    await user.click(screen.getByRole('button', { name: 'Low energy' }))
    expect(screen.getByRole('button', { name: 'Low energy' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.queryByText('Run 5k')).toBeNull()
    expect(screen.getByText('Pay rent')).toBeTruthy()
    expect(screen.getByText('Read book')).toBeTruthy()
  })

  it('view tabs show upcoming, undated and done tasks', async () => {
    fakeApi([
      { date: TODAY, data: { title: 'Now' } },
      { date: plus(3), data: { title: 'Later one' } },
      { date: null, data: { title: 'Someday one' } },
      { date: TODAY, data: { title: 'Finished one', done: true, doneOn: TODAY } },
    ])
    const { user } = mount()
    await screen.findByText('Now')
    expect(screen.queryByText('Later one')).toBeNull()
    await user.click(tab('Upcoming'))
    expect(screen.getByText('Later one')).toBeTruthy()
    await user.click(tab('No date'))
    expect(screen.getByText('Someday one')).toBeTruthy()
    await user.click(tab('Done'))
    expect(screen.getByText('Finished one')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Mark Finished one not done' })).toBeTruthy()
    await user.click(tab('All'))
    expect(screen.getByText('Now')).toBeTruthy()
    expect(screen.queryByText('Finished one')).toBeNull()
  })

  it('shows empty states per view', async () => {
    fakeApi()
    const { user } = mount()
    expect(await screen.findByText('Nothing due today. Enjoy the space.')).toBeTruthy()
    await user.click(tab('Upcoming'))
    expect(screen.getByText('Nothing planned ahead yet.')).toBeTruthy()
    await user.click(tab('Done'))
    expect(screen.getByText('Nothing finished yet. You will get there.')).toBeTruthy()
  })

  it('deletes after a confirm', async () => {
    const { calls, store } = fakeApi([{ date: TODAY, data: { title: 'Old thing' } }])
    const { user } = mount()
    await user.click(await screen.findByRole('button', { name: 'Edit Old thing' }))
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.getByText('Delete this task?')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Keep it' }))
    expect(writes(calls, 'DELETE')).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))
    await waitFor(() => expect(store).toHaveLength(0))
    await waitFor(() => expect(screen.queryByText('Old thing')).toBeNull())
  })

  it('shows an error state and retries', async () => {
    const api = fakeApi([{ date: TODAY, data: { title: 'Back again' } }])
    api.fail(true)
    const { user } = mount()
    expect(await screen.findByText('We could not load your tasks.')).toBeTruthy()
    api.fail(false)
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Back again')).toBeTruthy()
  })
})

function mount_with(seed: Seed[]) {
  fakeApi(seed)
  return mount()
}

