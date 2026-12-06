import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import { ToastProvider } from '../components/ui/Toast'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { addDays, parseISO, toISO, todayISO } from '../lib/dates'
import { habitLogClientId, type Habit } from '../lib/habits'
import { useHabits } from '../lib/hooks/useHabits'

const TODAY = todayISO()
const day = (o: number) => toISO(addDays(parseISO(TODAY), o))

interface Rec { id: string; type: string; clientId: string | null; date: string | null; data: Record<string, unknown>; createdAt: string; updatedAt: string }
interface Call { method: string; url: string; body: any }
type Seed = { id: string; type: string; date: string | null; data: Record<string, unknown>; clientId?: string }

function fakeApi(seed: Seed[] = []) {
  const calls: Call[] = []
  const store: Rec[] = seed.map((r, i) => ({ clientId: null, ...r, createdAt: `2025-01-0${i % 9 + 1}T12:00:00Z`, updatedAt: '' }))
  let n = 0
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      const body = init?.body ? JSON.parse(String(init.body)) : null
      calls.push({ method, url, body })
      const m = /\/api\/records\/([a-z_]+)(?:\/([^?]+))?(?:\?(.*))?/.exec(url)
      if (!m) return json({ error: 'nope' }, 404)
      const [, type, id, qs] = m
      if (method === 'GET') {
        const q = new URLSearchParams(qs ?? '')
        const from = q.get('from') ?? '0000'
        const to = q.get('to') ?? '9999'
        return json(store.filter((r) => r.type === type && (q.has('from') || q.has('to') ? !!r.date && r.date >= from && r.date <= to : true)))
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
      const dup = body.clientId ? store.find((r) => r.type === type && r.clientId === body.clientId) : undefined
      if (dup) return json(dup)
      const rec: Rec = { id: `new-${++n}`, type, clientId: body.clientId ?? null, date: body.date ?? null, data: body.data, createdAt: '2025-06-01T12:00:00Z', updatedAt: '' }
      store.push(rec)
      return json(rec)
    }),
  )
  return { calls, store }
}

function mount() {
  localStorage.setItem('bloomly.token', 't')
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
  const hook = renderHook(() => useHabits(), { wrapper })
  return { ...hook, react }
}

const writes = (calls: Call[], type: string, method?: string) => calls.filter((c) => c.method !== 'GET' && c.url.includes(`/records/${type}`) && (!method || c.method === method))
const habitSeed = (id: string, data: Record<string, unknown> = {}): Seed => ({ id, type: 'habit', date: day(-100), data: { name: id, plant: 'tulip', ...data } })
const logSeed = (habitId: string, offset: number, count = 1): Seed => ({
  id: `log-${habitId}-${offset}`,
  type: 'habit_log',
  date: day(offset),
  clientId: habitLogClientId(habitId, day(offset)),
  data: { habitId, count },
})

async function ready(r: ReturnType<typeof mount>) {
  await waitFor(() => expect(r.result.current.loading).toBe(false))
}
const habitOf = (r: ReturnType<typeof mount>, id: string): Habit => r.result.current.habits.find((h) => h.id === id)!

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('useHabits', () => {
  it('addHabit posts the trimmed habit dated today', async () => {
    const { calls } = fakeApi()
    const r = mount()
    await ready(r)
    let saved: Habit | null = null
    await act(async () => {
      saved = await r.result.current.addHabit({ name: '  Drink water ', plant: 'sunflower', target: 8, unit: 'glasses' })
    })
    const posts = writes(calls, 'habit', 'POST')
    expect(posts).toHaveLength(1)
    expect(posts[0].body).toMatchObject({ date: TODAY, data: { name: 'Drink water', plant: 'sunflower', target: 8, unit: 'glasses' } })
    expect(saved).toMatchObject({ name: 'Drink water', date: TODAY })
    await waitFor(() => expect(r.result.current.habits).toHaveLength(1))
  })

  it('a validation error sends nothing', async () => {
    const { calls } = fakeApi()
    const r = mount()
    await ready(r)
    let saved: Habit | null | undefined
    await act(async () => {
      saved = await r.result.current.addHabit({ name: '   ', plant: 'rose' })
    })
    expect(saved).toBeNull()
    expect(writes(calls, 'habit')).toHaveLength(0)
  })

  it('checkIn creates the log, then PUTs the next count up to the target', async () => {
    const { calls } = fakeApi([habitSeed('h1', { target: 3 })])
    const r = mount()
    await ready(r)
    await act(async () => {
      expect(await r.result.current.checkIn(habitOf(r, 'h1'))).toBe(true)
    })
    const post = writes(calls, 'habit_log', 'POST')
    expect(post).toHaveLength(1)
    expect(post[0].body).toMatchObject({ clientId: `habit-h1-${TODAY}`, date: TODAY, data: { habitId: 'h1', count: 1 } })
    await waitFor(() => expect(r.result.current.statsOf(habitOf(r, 'h1')).countToday).toBe(1))
    await act(async () => {
      await r.result.current.checkIn(habitOf(r, 'h1'))
    })
    const put = writes(calls, 'habit_log', 'PUT')
    expect(put).toHaveLength(1)
    expect(put[0].body.data).toMatchObject({ habitId: 'h1', count: 2 })
    await waitFor(() => expect(r.result.current.statsOf(habitOf(r, 'h1')).countToday).toBe(2))
    expect(r.react).not.toHaveBeenCalled()
  })

  it('setCount 0 deletes the log; undoCheckIn steps back', async () => {
    const { calls, store } = fakeApi([habitSeed('h1', { target: 3 }), logSeed('h1', 0, 2)])
    const r = mount()
    await ready(r)
    await waitFor(() => expect(r.result.current.logs).toHaveLength(1))
    await act(async () => {
      await r.result.current.undoCheckIn(habitOf(r, 'h1'))
    })
    expect(writes(calls, 'habit_log', 'PUT')[0].body.data.count).toBe(1)
    await waitFor(() => expect(r.result.current.logs[0].count).toBe(1))
    await act(async () => {
      expect(await r.result.current.setCount(habitOf(r, 'h1'), TODAY, 0)).toBe(true)
    })
    expect(writes(calls, 'habit_log', 'DELETE')).toHaveLength(1)
    expect(store.filter((x) => x.type === 'habit_log')).toHaveLength(0)
    await waitFor(() => expect(r.result.current.logs).toHaveLength(0))
  })

  it('refuses a future date', async () => {
    const { calls } = fakeApi([habitSeed('h1')])
    const r = mount()
    await ready(r)
    await act(async () => {
      expect(await r.result.current.setCount(habitOf(r, 'h1'), day(1), 1)).toBe(false)
    })
    expect(writes(calls, 'habit_log')).toHaveLength(0)
  })

  it('deleteHabit removes its logs, then the habit', async () => {
    const { calls, store } = fakeApi([habitSeed('h1'), habitSeed('h2'), logSeed('h1', -1), logSeed('h1', -2), logSeed('h2', -1)])
    const r = mount()
    await ready(r)
    await waitFor(() => expect(r.result.current.logs).toHaveLength(3))
    await act(async () => {
      expect(await r.result.current.deleteHabit(habitOf(r, 'h1'))).toBe(true)
    })
    const dels = calls.filter((c) => c.method === 'DELETE').map((c) => c.url)
    expect(dels).toHaveLength(3)
    expect(dels[2]).toContain('/records/habit/h1')
    expect(dels.slice(0, 2).every((u) => u.includes('/records/habit_log/'))).toBe(true)
    expect(store.map((x) => x.id).sort()).toEqual(['h2', 'log-h2--1'])
  })

  it('setArchived moves a habit to archived', async () => {
    fakeApi([habitSeed('h1')])
    const r = mount()
    await ready(r)
    await act(async () => {
      await r.result.current.setArchived(habitOf(r, 'h1'), true)
    })
    await waitFor(() => expect(r.result.current.archived.map((h) => h.id)).toEqual(['h1']))
    expect(r.result.current.habits).toHaveLength(0)
  })

  describe('bunny reactions', () => {
    it('happy when one of several habits is watered', async () => {
      fakeApi([habitSeed('h1', { plant: 'rose' }), habitSeed('h2')])
      const r = mount()
      await ready(r)
      await act(async () => {
        await r.result.current.checkIn(habitOf(r, 'h1'))
      })
      expect(r.react).toHaveBeenCalledTimes(1)
      expect(r.react.mock.calls[0][0]).toBe('happy')
      expect(r.react.mock.calls[0][1]?.line).toContain('rose')
    })

    it('celebrates the whole garden once the last due habit is done', async () => {
      fakeApi([habitSeed('h1'), habitSeed('h2')])
      const r = mount()
      await ready(r)
      await act(async () => {
        await r.result.current.checkIn(habitOf(r, 'h1'))
      })
      await waitFor(() => expect(r.result.current.summary).toEqual({ due: 2, done: 1 }))
      await act(async () => {
        await r.result.current.checkIn(habitOf(r, 'h2'))
      })
      expect(r.react).toHaveBeenLastCalledWith('celebrating', expect.objectContaining({ line: 'Your whole garden is watered today!' }))
    })

    it('celebrates a 3-day streak', async () => {
      fakeApi([habitSeed('h1', { plant: 'lavender' }), habitSeed('h2'), logSeed('h1', -1), logSeed('h1', -2)])
      const r = mount()
      await ready(r)
      await waitFor(() => expect(r.result.current.logs).toHaveLength(2))
      await act(async () => {
        await r.result.current.checkIn(habitOf(r, 'h1'))
      })
      expect(r.react).toHaveBeenLastCalledWith('celebrating', expect.objectContaining({ line: '3 days in a row! Your lavender is thriving.' }))
    })

    it('does not react again when already at the target', async () => {
      fakeApi([habitSeed('h1'), logSeed('h1', 0)])
      const r = mount()
      await ready(r)
      await waitFor(() => expect(r.result.current.logs).toHaveLength(1))
      await act(async () => {
        await r.result.current.checkIn(habitOf(r, 'h1'))
      })
      expect(r.react).not.toHaveBeenCalled()
    })
  })

  it('statsOf reports a seeded history', async () => {
    fakeApi([habitSeed('h1', { target: 2 }), logSeed('h1', -1, 2), logSeed('h1', -2, 2), logSeed('h1', -3, 1), logSeed('h1', -5, 2), logSeed('h1', 0, 1)])
    const r = mount()
    await ready(r)
    await waitFor(() => expect(r.result.current.logs).toHaveLength(5))
    const s = r.result.current.statsOf(habitOf(r, 'h1'))
    expect(s).toMatchObject({ current: 2, best: 2, total: 3, stage: 2, thirsty: false, countToday: 1, doneToday: false, dueToday: true })
    expect(s.rate30).toBeCloseTo(3 / 30)
    expect(r.result.current.summary).toEqual({ due: 1, done: 0 })
  })
})
