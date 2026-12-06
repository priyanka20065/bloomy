import { act, render, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import { ToastProvider } from '../components/ui/Toast'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { addDays, parseISO, toISO, todayISO } from '../lib/dates'
import { useTasks } from '../lib/hooks/useTasks'

const TODAY = todayISO()
const plus = (n: number) => toISO(addDays(parseISO(TODAY), n))
interface Rec { id: string; type: string; clientId: string | null; date: string | null; data: Record<string, unknown>; createdAt: string; updatedAt: string }
interface Call { method: string; url: string; body: any }
type Seed = { date: string | null; data: Record<string, unknown> }

function fakeApi(seed: Seed[] = []) {
  const calls: Call[] = []
  const store: Rec[] = seed.map((r, i) => ({ ...r, type: 'task', id: `seed-${i}`, clientId: null, createdAt: '2025-01-01', updatedAt: '' }))
  let n = 0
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
  return { calls, store }
}

type Hook = ReturnType<typeof useTasks>
function mount() {
  localStorage.setItem('bloomly.token', 't')
  localStorage.setItem('bloomly.user', JSON.stringify({ id: '1', email: 'e@b.co', name: 'Elena Rose', profile: { onboardingCompleted: true } }))
  const bus = createReactionBus()
  const react = vi.spyOn(bus, 'react')
  const ref: { current: Hook } = { current: null as never }
  function Probe() {
    ref.current = useTasks()
    return null
  }
  const wrap = (c: ReactNode) => (
    <MemoryRouter>
      <AuthProvider>
        <ToastProvider>
          <BunnyBusProvider bus={bus}>{c}</BunnyBusProvider>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>
  )
  render(wrap(<Probe />))
  return { hook: ref, react }
}
const writes = (calls: Call[], method?: string) => calls.filter((c) => c.method !== 'GET' && c.url.includes('/records/task') && (!method || c.method === method))
const loaded = async (hook: { current: Hook }) => waitFor(() => expect(hook.current.loading).toBe(false))

afterEach(() => vi.unstubAllGlobals())

describe('useTasks', () => {
  it('loads all tasks without a date range', async () => {
    const { calls } = fakeApi([{ date: null, data: { title: 'Someday' } }])
    const { hook } = mount()
    await waitFor(() => expect(hook.current.tasks).toHaveLength(1))
    expect(hook.current.tasks[0]).toMatchObject({ id: 'seed-0', title: 'Someday', date: null })
    expect(calls.find((c) => c.method === 'GET')!.url).not.toMatch(/from=|to=/)
  })

  it('adds with a due date and without one; no day clientId', async () => {
    const { calls } = fakeApi()
    const { hook } = mount()
    await loaded(hook)
    let t1: unknown
    await act(async () => {
      t1 = await hook.current.add({ title: ' Buy milk ', priority: 'high' }, plus(1))
      await hook.current.add({ title: 'Someday thing' }, null)
    })
    expect(t1).toMatchObject({ title: 'Buy milk', date: plus(1) })
    const [a, b] = writes(calls, 'POST')
    expect(a.body).toMatchObject({ date: plus(1), data: { title: 'Buy milk', priority: 'high' } })
    expect(b.body.date ?? null).toBeNull()
    for (const p of [a, b]) expect(p.body.clientId).not.toContain(TODAY)
    expect(hook.current.tasks).toHaveLength(2)
  })

  it('a validation error sends nothing', async () => {
    const { calls } = fakeApi()
    const { hook } = mount()
    await loaded(hook)
    let r: unknown = 'x'
    await act(async () => {
      r = await hook.current.add({ title: '  ' }, null)
    })
    expect(r).toBeNull()
    expect(writes(calls)).toHaveLength(0)
  })

  it('update can clear the due date', async () => {
    const { calls } = fakeApi([{ date: plus(2), data: { title: 'A' } }])
    const { hook } = mount()
    await waitFor(() => expect(hook.current.tasks).toHaveLength(1))
    await act(async () => {
      await hook.current.update(hook.current.tasks[0], { title: 'A2' }, null)
    })
    const put = writes(calls, 'PUT')[0]
    expect(put.body.date).toBeNull()
    expect(put.body.data.title).toBe('A2')
    expect(hook.current.tasks[0].date).toBeNull()
    // undefined keeps the date
    await act(async () => {
      await hook.current.update(hook.current.tasks[0], { notes: 'hi' })
    })
    expect(writes(calls, 'PUT')[1].body.date).toBeNull()
  })

  it('toggle completes, then undo restores the exact previous data and date', async () => {
    const { calls } = fakeApi([{ date: plus(3), data: { title: 'A', priority: 'low' } }])
    const { hook, react } = mount()
    await waitFor(() => expect(hook.current.tasks).toHaveLength(1))
    let res: Awaited<ReturnType<Hook['toggle']>> = null
    await act(async () => {
      res = await hook.current.toggle(hook.current.tasks[0])
    })
    const put = writes(calls, 'PUT')[0]
    expect(put.body).toEqual({ date: plus(3), data: { title: 'A', priority: 'low', done: true, doneOn: TODAY } })
    expect(react).toHaveBeenCalledTimes(1)
    expect(react.mock.calls[0][0]).toBe('happy')
    await act(async () => {
      await res!.undo()
    })
    expect(writes(calls, 'PUT')[1].body).toEqual({ date: plus(3), data: { title: 'A', priority: 'low' } })
    expect(react).toHaveBeenCalledTimes(1)
  })

  it('toggling a done task reopens it without a reaction', async () => {
    const { calls } = fakeApi([{ date: null, data: { title: 'A', done: true, doneOn: TODAY } }])
    const { hook, react } = mount()
    await waitFor(() => expect(hook.current.tasks).toHaveLength(1))
    await act(async () => {
      await hook.current.toggle(hook.current.tasks[0])
    })
    expect(writes(calls, 'PUT')[0].body).toEqual({ date: null, data: { title: 'A' } })
    expect(react).not.toHaveBeenCalled()
  })

  it('a weekly repeating task moves forward instead of finishing', async () => {
    const { calls } = fakeApi([{ date: plus(-1), data: { title: 'Water plants', repeat: 'weekly' } }])
    const { hook } = mount()
    await waitFor(() => expect(hook.current.tasks).toHaveLength(1))
    await act(async () => {
      await hook.current.toggle(hook.current.tasks[0])
    })
    const put = writes(calls, 'PUT')[0].body
    expect(put.date).toBe(plus(6))
    expect(put.data).toMatchObject({ repeat: 'weekly', timesDone: 1, lastDoneOn: TODAY })
    expect(put.data.done).not.toBe(true)
  })

  it('celebrates when the last task due today is completed, otherwise cheers', async () => {
    fakeApi([
      { date: TODAY, data: { title: 'One' } },
      { date: plus(-1), data: { title: 'Two' } },
      { date: plus(4), data: { title: 'Later' } },
    ])
    const { hook, react } = mount()
    await waitFor(() => expect(hook.current.tasks).toHaveLength(3))
    const byTitle = (t: string) => hook.current.tasks.find((x) => x.title === t)!
    await act(async () => {
      await hook.current.toggle(byTitle('One'))
    })
    expect(react.mock.calls.map((c) => c[0])).toEqual(['happy'])
    await act(async () => {
      await hook.current.toggle(byTitle('Two'))
    })
    expect(react.mock.calls[1][0]).toBe('celebrating')
    expect(react.mock.calls[1][1]).toMatchObject({ line: 'All done for today!' })
    await act(async () => {
      await hook.current.toggle(byTitle('Later'))
    })
    expect(react.mock.calls[2][0]).toBe('happy')
  })

  it('toggleSubtask flips one subtask with a PUT', async () => {
    const { calls } = fakeApi([{ date: plus(1), data: { title: 'A', subtasks: [{ text: 'a' }, { text: 'b', done: true }] } }])
    const { hook } = mount()
    await waitFor(() => expect(hook.current.tasks).toHaveLength(1))
    await act(async () => {
      await hook.current.toggleSubtask(hook.current.tasks[0], 0)
    })
    const put = writes(calls, 'PUT')[0].body
    expect(put.date).toBe(plus(1))
    expect(put.data.subtasks).toEqual([{ text: 'a', done: true }, { text: 'b', done: true }])
  })

  it('remove deletes the record', async () => {
    const { calls } = fakeApi([{ date: null, data: { title: 'A' } }])
    const { hook } = mount()
    await waitFor(() => expect(hook.current.tasks).toHaveLength(1))
    let ok = false
    await act(async () => {
      ok = await hook.current.remove(hook.current.tasks[0])
    })
    expect(ok).toBe(true)
    expect(writes(calls, 'DELETE')).toHaveLength(1)
    expect(hook.current.tasks).toHaveLength(0)
  })
})
