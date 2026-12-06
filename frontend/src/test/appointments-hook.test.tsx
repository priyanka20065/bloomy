import { act, render, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/ui/Toast'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { addDays, todayISO, toISO, parseISO } from '../lib/dates'
import { useAppointments } from '../lib/hooks/useAppointments'

interface Rec { id: string; type: string; clientId: string | null; date: string | null; data: Record<string, unknown>; createdAt: string; updatedAt: string }
interface Call { method: string; url: string; body: any }
const TODAY = todayISO()
const tomorrow = toISO(addDays(parseISO(TODAY), 1))
const lastWeek = toISO(addDays(parseISO(TODAY), -7))

function fakeApi(seed: { date: string; data: Record<string, unknown> }[] = []) {
  const calls: Call[] = []
  const store: Rec[] = seed.map((r, i) => ({ ...r, id: `seed-${i}`, type: 'appointment', clientId: null, createdAt: '2025-01-01', updatedAt: '' }))
  let n = 0
  const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200 })
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : null
    calls.push({ method, url, body })
    if (url.startsWith('/api/me')) return json({ id: '1', email: 'e@b.co', name: 'E', profile: { onboardingCompleted: true } })
    const m = /\/api\/records\/([a-z_]+)(?:\/([^?]+))?/.exec(url)!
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
    const rec: Rec = { id: `new-${++n}`, type, clientId: body.clientId ?? null, date: body.date, data: body.data, createdAt: '2025-06-01', updatedAt: '' }
    store.push(rec)
    return json(rec)
  }))
  return { calls, store }
}

let hook: ReturnType<typeof useAppointments>
function Probe() {
  hook = useAppointments()
  return null
}
function mount() {
  localStorage.setItem('bloomly.token', 't')
  localStorage.setItem('bloomly.user', JSON.stringify({ id: '1', email: 'e@b.co', name: 'E', profile: { onboardingCompleted: true } }))
  const bus = createReactionBus()
  const react = vi.spyOn(bus, 'react')
  render(
    <MemoryRouter>
      <AuthProvider>
        <ToastProvider>
          <BunnyBusProvider bus={bus}>
            <Probe />
          </BunnyBusProvider>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
  return { react }
}
const writes = (calls: Call[], m: string) => calls.filter((c) => c.method === m && c.url.includes('/records/appointment'))
const loaded = () => waitFor(() => expect(hook?.loading).toBe(false))

afterEach(() => vi.unstubAllGlobals())

describe('useAppointments', () => {
  it('add posts hub general and the bunny reacts', async () => {
    const { calls } = fakeApi()
    const { react } = mount()
    await loaded()
    let saved: unknown
    await act(async () => {
      saved = await hook.add({ doctor: ' Dr Rao ', time: '09:30' }, tomorrow)
    })
    expect(saved).toMatchObject({ doctor: 'Dr Rao', date: tomorrow, hub: 'general' })
    const post = writes(calls, 'POST')
    expect(post).toHaveLength(1)
    expect(post[0].body.date).toBe(tomorrow)
    expect(post[0].body.data).toEqual({ doctor: 'Dr Rao', time: '09:30', hub: 'general' })
    expect(react).toHaveBeenCalledWith('motivational', { line: 'Planning ahead is a kind thing to do for yourself.', durationMs: 3500 })
    expect(hook.appointments).toHaveLength(1)
  })
  it('a validation error sends nothing', async () => {
    const { calls } = fakeApi()
    const { react } = mount()
    await loaded()
    let saved: unknown = 'x'
    await act(async () => {
      saved = await hook.add({ doctor: '  ' }, tomorrow)
    })
    expect(saved).toBeNull()
    expect(writes(calls, 'POST')).toHaveLength(0)
    expect(react).not.toHaveBeenCalled()
  })
  it('update keeps unknown and old fields', async () => {
    const { calls, store } = fakeApi([{ date: tomorrow, data: { doctor: 'Dr Rao', hub: 'pcos', reason: 'Review', someFutureKey: 1 } }])
    mount()
    await waitFor(() => expect(hook.appointments).toHaveLength(1))
    await act(async () => {
      await hook.update(hook.appointments[0], { time: '10:00', notes: 'ok' })
    })
    const put = writes(calls, 'PUT')[0]
    expect(put.body.data).toEqual({ doctor: 'Dr Rao', hub: 'pcos', reason: 'Review', someFutureKey: 1, time: '10:00', notes: 'ok' })
    expect(store[0].data.someFutureKey).toBe(1)
  })
  it('toggleDone sets then clears done', async () => {
    const { calls } = fakeApi([{ date: tomorrow, data: { doctor: 'Dr Rao' } }])
    mount()
    await waitFor(() => expect(hook.appointments).toHaveLength(1))
    await act(async () => {
      await hook.toggleDone(hook.appointments[0])
    })
    expect(writes(calls, 'PUT')[0].body.data.done).toBe(true)
    expect(hook.past).toHaveLength(1)
    await act(async () => {
      await hook.toggleDone(hook.appointments[0])
    })
    expect(writes(calls, 'PUT')[1].body.data).toEqual({ doctor: 'Dr Rao' })
    expect(hook.upcoming).toHaveLength(1)
  })
  it('remove deletes', async () => {
    const { calls } = fakeApi([{ date: tomorrow, data: { doctor: 'Dr Rao' } }])
    mount()
    await waitFor(() => expect(hook.appointments).toHaveLength(1))
    let ok = false
    await act(async () => {
      ok = await hook.remove(hook.appointments[0])
    })
    expect(ok).toBe(true)
    expect(writes(calls, 'DELETE')).toHaveLength(1)
    expect(hook.appointments).toHaveLength(0)
  })
  it('splits upcoming and past from seeded data', async () => {
    fakeApi([
      { date: lastWeek, data: { doctor: 'Old' } },
      { date: tomorrow, data: { doctor: 'Soon' } },
      { date: addDays(parseISO(TODAY), 30).toISOString().slice(0, 0) + toISO(addDays(parseISO(TODAY), 30)), data: { doctor: 'Later' } },
    ])
    mount()
    await waitFor(() => expect(hook.appointments).toHaveLength(3))
    expect(hook.upcoming.map((a) => a.doctor)).toEqual(['Soon', 'Later'])
    expect(hook.past.map((a) => a.doctor)).toEqual(['Old'])
    expect(hook.next?.doctor).toBe('Soon')
  })
})
