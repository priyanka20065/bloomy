import { render, screen, waitFor, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import { ToastProvider } from '../components/ui/Toast'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { todayISO } from '../lib/dates'
import { Health } from '../pages/Health'
import { LiverHub } from '../pages/LiverHub'
import { PcosHub } from '../pages/PcosHub'
const TODAY = todayISO()
interface Rec { id: string; type: string; clientId: string | null; date: string | null; data: Record<string, unknown>; createdAt: string; updatedAt: string }
interface Call { method: string; url: string; body: any }
type Seed = { type: string; date: string | null; data: Record<string, unknown> }

/** Stateful in-memory fake of the records API. */
function fakeApi(opts: { seed?: Seed[] } = {}) {
  const calls: Call[] = []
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
  return { calls, store }
}
function mount(ui: ReactElement, conditions: string[] = ['PCOS', 'Fatty liver']) {
  localStorage.setItem('bloomly.token', 't')
  localStorage.setItem('bloomly.user', JSON.stringify({ id: '1', email: 'e@b.co', name: 'Elena Rose', profile: { onboardingCompleted: true, conditions } }))
  const bus = createReactionBus()
  render(
    <MemoryRouter>
      <AuthProvider>
        <ToastProvider>
          <BunnyBusProvider bus={bus}>
            {ui}
          </BunnyBusProvider>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
  return bus
}
afterEach(() => vi.unstubAllGlobals())
const harmony = async () => within(await screen.findByLabelText('PCOS and hormonal harmony'))
const harmonyReady = async () => {
  const card = await harmony()
  await waitFor(() => expect(card.queryByText('Check-ins')).toBeInTheDocument())
  return card
}

describe('Phase 6 daily metrics in Health, Liver and PCOS', () => {
  it('Health Harmony card counts an activity_log with no check-ins, and Check-ins stays at 0', async () => {
    fakeApi({ seed: [{ type: 'activity_log', date: TODAY, data: { durationMin: 30, category: 'walking' } }] })
    mount(<Health />)
    const card = await harmonyReady()
    expect(card.getByText('0 of 7 days')).toBeInTheDocument()
    expect(card.getByText('Avg exercise').parentElement).toHaveTextContent('30 min')
  })

  it('Health Harmony card uses the activity_log, not check-in plus log (no double counting)', async () => {
    fakeApi({
      seed: [
        { type: 'wellness_log', date: TODAY, data: { exerciseMin: 10, energy: 4 } },
        { type: 'activity_log', date: TODAY, data: { durationMin: 30, category: 'walking' } },
      ],
    })
    mount(<Health />)
    const card = await harmonyReady()
    expect(card.getByText('1 of 7 days')).toBeInTheDocument()
    expect(card.getByText('Avg exercise').parentElement).toHaveTextContent('30 min')
    expect(card.getByText('Avg exercise').parentElement).not.toHaveTextContent(/40|10 min/)
  })

  it('Health Harmony card shows the check-in value when there is no activity_log', async () => {
    fakeApi({ seed: [{ type: 'wellness_log', date: TODAY, data: { exerciseMin: 10 } }] })
    mount(<Health />)
    const card = await harmonyReady()
    expect(card.getByText('Avg exercise').parentElement).toHaveTextContent('10 min')
  })

  it('Health Harmony card shows the empty prompt when nothing is logged', async () => {
    fakeApi()
    mount(<Health />)
    expect(await screen.findByText(/Nothing logged yet/)).toBeInTheDocument()
  })

  it('Health shows no PCOS card or hub link for a user who did not choose PCOS', async () => {
    fakeApi()
    mount(<Health />, ['Thyroid'])
    await screen.findByLabelText('Cycle ribbon').catch(() => undefined)
    await screen.findByRole('region', { name: 'Modules' })
    expect(screen.queryByLabelText('PCOS and hormonal harmony')).toBeNull()
    expect(screen.queryByText('Open PCOS Hub')).toBeNull()
    expect(screen.queryByText(/PCOS/)).toBeNull()
  })

  it('Health Harmony card is not empty when there is only a sleep_log', async () => {
    fakeApi({ seed: [{ type: 'sleep_log', date: TODAY, data: { durationMin: 450 } }] })
    mount(<Health />)
    const card = await harmonyReady()
    expect(card.queryByText(/Nothing logged yet/)).toBeNull()
  })

  it('Liver hub activity card reflects activity_log minutes and steps_log steps', async () => {
    fakeApi({
      seed: [
        { type: 'activity_log', date: TODAY, data: { durationMin: 30, category: 'walking' } },
        { type: 'steps_log', date: TODAY, data: { steps: 6000, source: 'manual' } },
      ],
    })
    mount(<LiverHub />)
    const card = within(await screen.findByLabelText('Steps and exercise'))
    await waitFor(() => {
      expect(card.getByLabelText(/^Daily steps\..*6,000 steps/)).toBeInTheDocument()
      expect(card.getByLabelText(/^Exercise minutes\..*30 min/)).toBeInTheDocument()
    })
  })

  it('PCOS hub weekly numbers include a sleep_log night when the check-in has no sleepHours', async () => {
    fakeApi({
      seed: [
        { type: 'wellness_log', date: TODAY, data: { energy: 4 } },
        { type: 'sleep_log', date: TODAY, data: { durationMin: 450 } },
      ],
    })
    mount(<PcosHub />)
    expect(await screen.findByLabelText('Sleep average 7.5 h')).toBeInTheDocument()
  })
})
