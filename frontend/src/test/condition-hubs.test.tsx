import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Suspense } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import { ConditionRoute } from '../components/app/ConditionRoute'
import { ToastProvider } from '../components/ui/Toast'
import { EDUCATION, HUB_DISCLAIMER } from '../data/education'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { CONDITION_HUB_CONFIG } from '../lib/conditionHubs'
import { addDays, parseISO, toISO, todayISO } from '../lib/dates'
import { CONDITION_HUBS_AVAILABLE, headerFor } from '../lib/nav'
import { DIAGNOSTIC_WORDS, HUB_SYMPTOM_IDS, NEW_HUBS, cleanWellness, isEmptyWellness, type NewHub } from '../lib/wellness'
import { ConditionHub } from '../pages/ConditionHub'
import { PcosHub } from '../pages/PcosHub'
import { medicalClaims } from './phase8-copy-patterns'

const TODAY = todayISO()
const rel = (n: number) => toISO(addDays(parseISO(TODAY), n))

/** The only fields the backend accepts on a wellness_log of a new hub (ConditionHubRules.ALLOWED). */
const ALLOWED = new Set(['hub', 'energy', 'sleepHours', 'sleepQuality', 'exerciseMin', 'steps', 'mood', 'nutrition', 'notes', 'acne', 'hairFall', 'skin', 'bloating', 'symptoms', 'glucose_mg_dl', 'systolic', 'diastolic', 'headache_level'])
const INTERPRETING = /\b(normal|abnormal|elevated|too high|too low|dangerous|healthy range|in range|out of range)\b/i

interface Rec {
  id: string
  type: string
  clientId: string | null
  date: string | null
  data: Record<string, unknown>
  createdAt: string
  updatedAt: string
}
interface Call {
  method: string
  url: string
  body: any
}
type Seed = { type: string; date: string | null; data: Record<string, unknown> }

/** Stateful in-memory fake of the records API. */
function fakeApi(seed: Seed[] = []) {
  const calls: Call[] = []
  const store: Rec[] = seed.map((r, i) => ({ ...r, id: `seed-${i}`, clientId: null, createdAt: `2025-01-0${(i % 9) + 1}`, updatedAt: '' }))
  let n = 0
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : null
    calls.push({ method, url, body })
    if (url.startsWith('/api/me')) return json({ id: '1', email: 'e@b.co', name: 'Elena Rose', profile: { onboardingCompleted: true } })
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
    const dup = body.clientId ? store.find((r) => r.clientId === body.clientId) : undefined
    if (dup) return json(dup)
    const rec: Rec = { id: `new-${++n}`, type, clientId: body.clientId ?? null, date: body.date ?? null, data: body.data, createdAt: '2025-06-01', updatedAt: '' }
    store.push(rec)
    return json(rec)
  })
  vi.stubGlobal('fetch', fn)
  return { calls, store }
}

function signIn(conditions: string[] = []) {
  localStorage.setItem('bloomly.token', 't')
  localStorage.setItem('bloomly.user', JSON.stringify({ id: '1', email: 'e@b.co', name: 'Elena Rose', profile: { onboardingCompleted: true, conditions } }))
}

function mount(ui: React.ReactElement) {
  const bus = createReactionBus()
  return render(
    <MemoryRouter>
      <AuthProvider>
        <ToastProvider>
          <BunnyBusProvider bus={bus}>
            <Suspense fallback={null}>{ui}</Suspense>
          </BunnyBusProvider>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
}

const writes = (calls: Call[], type: string, method?: string) => calls.filter((c) => c.method !== 'GET' && c.url.includes(`/records/${type}`) && (!method || c.method === method))

beforeEach(() => signIn())
afterEach(() => vi.unstubAllGlobals())

describe.each(NEW_HUBS)('%s hub', (hub) => {
  const cfg = CONDITION_HUB_CONFIG[hub]
  const symptom = cfg.symptoms[0]

  it('renders its header, not-medical-advice note, empty states, learning cards and check-in', async () => {
    fakeApi()
    mount(<ConditionHub hubKey={hub} />)
    expect(await screen.findByRole('heading', { name: cfg.title })).toBeInTheDocument()
    expect(screen.getAllByText(/not medical advice/i).length).toBeGreaterThan(0)
    expect(await screen.findByText('No notes yet')).toBeInTheDocument()
    expect(screen.getByText('Nothing booked')).toBeInTheDocument()
    expect(screen.getByText('No entries this week')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save check-in' })).toBeInTheDocument()
    expect(screen.getByText('Good to know')).toBeInTheDocument()
    for (const c of cfg.education) expect(screen.getByRole('heading', { name: c.title })).toBeInTheDocument()
    for (const s of cfg.symptoms) expect(screen.getByRole('checkbox', { name: s.label })).toBeInTheDocument()
  })

  it('saves a check-in with hub set and only allowed fields, then shows it after a reload', async () => {
    const user = userEvent.setup()
    const api = fakeApi()
    const view = mount(<ConditionHub hubKey={hub} />)
    await screen.findByRole('button', { name: 'Save check-in' })
    await user.click(screen.getByRole('radio', { name: 'Energy: 4' }))
    await user.click(screen.getByRole('checkbox', { name: symptom.label }))
    await user.type(screen.getByLabelText('Sleep (hours)'), '7.5')
    for (const m of cfg.readings) {
      const field = { glucose_mg_dl: 'Glucose reading (mg/dL)', systolic: 'Systolic (mmHg)', diastolic: 'Diastolic (mmHg)', headache_level: 'Headache level (0 to 10)' }[m as string]!
      await user.type(screen.getByLabelText(field), m === 'glucose_mg_dl' ? '104.5' : m === 'systolic' ? '121' : m === 'diastolic' ? '79' : '4')
    }
    await user.click(screen.getByRole('button', { name: 'Save check-in' }))
    expect(await screen.findByText('Check-in saved.')).toBeInTheDocument()
    const created = writes(api.calls, 'wellness_log', 'POST')
    expect(created).toHaveLength(1)
    const data = created[0].body.data as Record<string, unknown>
    expect(created[0].body).toMatchObject({ clientId: `wellness_log-${TODAY}`, date: TODAY })
    expect(data).toMatchObject({ hub, energy: 4, sleepHours: 7.5, symptoms: [symptom.id] })
    expect(Object.keys(data).every((k) => ALLOWED.has(k))).toBe(true)
    if (cfg.readings.includes('glucose_mg_dl')) expect(data.glucose_mg_dl).toBe(104.5)
    if (cfg.readings.includes('systolic')) expect(data).toMatchObject({ systolic: 121, diastolic: 79 })
    if (cfg.readings.includes('headache_level')) expect(data.headache_level).toBe(4)

    view.unmount()
    mount(<ConditionHub hubKey={hub} />)
    expect(await screen.findByRole('button', { name: 'Update check-in' })).toBeInTheDocument()
    expect(screen.getByLabelText('Sleep (hours)')).toHaveValue(7.5)
    expect(screen.getByRole('radio', { name: 'Energy: 4' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: symptom.label })).toBeChecked()
  })

  it('adds a note and an appointment tagged with this hub', async () => {
    const user = userEvent.setup()
    const api = fakeApi()
    mount(<ConditionHub hubKey={hub} />)
    await screen.findByText('No notes yet')
    await user.type(screen.getByLabelText('Note title'), 'Question')
    await user.type(screen.getByLabelText('Note'), 'Ask about my routine')
    await user.click(screen.getByRole('button', { name: 'Add note' }))
    expect(await screen.findByRole('heading', { name: 'Question' })).toBeInTheDocument()
    expect(writes(api.calls, 'health_note', 'POST')[0].body).toMatchObject({ date: TODAY, data: { hub, title: 'Question', body: 'Ask about my routine' } })

    await user.clear(screen.getByLabelText('Appointment date'))
    await user.type(screen.getByLabelText('Appointment date'), rel(3))
    await user.type(screen.getByLabelText('Doctor'), 'Dr. Rao')
    await user.click(screen.getByRole('button', { name: 'Add appointment' }))
    expect(await screen.findByRole('heading', { name: 'Dr. Rao' })).toBeInTheDocument()
    expect(writes(api.calls, 'appointment', 'POST')[0].body).toMatchObject({ date: rel(3), data: { doctor: 'Dr. Rao', hub } })
  })

  it('shows weekly averages for logged days', async () => {
    fakeApi([
      { type: 'wellness_log', date: rel(0), data: { hub, energy: 4, sleepHours: 8 } },
      { type: 'wellness_log', date: rel(-1), data: { hub, energy: 2, sleepHours: 6 } },
    ])
    mount(<ConditionHub hubKey={hub} />)
    const week = await screen.findByRole('region', { name: 'Weekly summary' })
    expect(within(week).getByText(/Checked in 2 of 7 days/)).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Monthly trends' })).toBeInTheDocument()
  })

  it('has copy that passes the medical-claim deny list and never interprets a number', () => {
    const texts = [cfg.title, cfg.intro, cfg.disclaimer, cfg.notesHint, ...cfg.education.flatMap((c) => [c.title, c.body]), ...cfg.symptoms.map((s) => s.label)]
    for (const t of texts) {
      expect(medicalClaims(t), t).toEqual([])
      expect(t).not.toMatch(DIAGNOSTIC_WORDS)
      expect(t).not.toMatch(INTERPRETING)
    }
    expect(EDUCATION[hub]).toBe(cfg.education)
    expect(HUB_DISCLAIMER[hub]).toBe(cfg.disclaimer)
    expect(cfg.education.some((c) => /doctor/i.test(c.body))).toBe(true)
    expect(cfg.symptoms.map((s) => s.id)).toEqual([...HUB_SYMPTOM_IDS[hub]])
  })

  it('has a header title, a module slot and a catalogue entry', () => {
    expect(CONDITION_HUBS_AVAILABLE.has(hub)).toBe(true)
    expect(headerFor(`/health/${hub === 'bp' ? 'blood-pressure' : hub}-hub`, [hub]).title).toBe(cfg.title)
  })
})

describe('readings are shown exactly as entered', () => {
  it('lists glucose and blood pressure as typed with units and no interpretation', async () => {
    fakeApi([
      { type: 'wellness_log', date: rel(0), data: { hub: 'diabetes', glucose_mg_dl: 104.5 } },
      { type: 'wellness_log', date: rel(-1), data: { hub: 'bp', systolic: 128, diastolic: 82 } },
    ])
    mount(<ConditionHub hubKey="diabetes" />)
    const recent = await screen.findByRole('region', { name: 'Recent entries' })
    expect(within(recent).getByText('Glucose reading: 104.5 mg/dL')).toBeInTheDocument()
    expect(recent.textContent).not.toMatch(INTERPRETING)
    expect(recent.textContent).not.toMatch(/\b(high|low)\b/i)
  })

  it('lists systolic and diastolic as typed', async () => {
    fakeApi([{ type: 'wellness_log', date: rel(0), data: { hub: 'bp', systolic: 128, diastolic: 82 } }])
    mount(<ConditionHub hubKey="bp" />)
    const recent = await screen.findByRole('region', { name: 'Recent entries' })
    expect(within(recent).getByText('Systolic: 128 mmHg')).toBeInTheDocument()
    expect(within(recent).getByText('Diastolic: 82 mmHg')).toBeInTheDocument()
  })

  it('rejects a reading outside the stored range and a fractional blood pressure value', async () => {
    const user = userEvent.setup()
    const api = fakeApi()
    mount(<ConditionHub hubKey="bp" />)
    await screen.findByRole('button', { name: 'Save check-in' })
    await user.type(screen.getByLabelText('Systolic (mmHg)'), '300')
    await user.type(screen.getByLabelText('Diastolic (mmHg)'), '80.5')
    await user.click(screen.getByRole('button', { name: 'Save check-in' }))
    expect(await screen.findByText('Systolic must be between 60 and 260')).toBeInTheDocument()
    expect(screen.getByText('Diastolic must be a whole number')).toBeInTheDocument()
    expect(writes(api.calls, 'wellness_log')).toHaveLength(0)
  })
})

describe('the daily record shared by all hubs', () => {
  it('keeps an older pcos check-in when a new hub saves the same day, and adds hub', async () => {
    const user = userEvent.setup()
    const api = fakeApi([{ type: 'wellness_log', date: TODAY, data: { energy: 3, acne: 1, nutrition: { veg: 2 } } }])
    mount(<ConditionHub hubKey="thyroid" />)
    await screen.findByRole('button', { name: 'Save check-in' })
    await user.click(screen.getByRole('checkbox', { name: 'Tiredness' }))
    await user.click(screen.getByRole('button', { name: 'Save check-in' }))
    await screen.findByText('Check-in saved.')
    const put = writes(api.calls, 'wellness_log', 'PUT')
    expect(put).toHaveLength(1)
    expect(put[0].body.data).toEqual({ hub: 'thyroid', energy: 3, acne: 1, nutrition: { veg: 2 }, symptoms: ['fatigue'] })
  })

  it('keeps another hub\'s readings but replaces its symptoms with this hub\'s own', async () => {
    const user = userEvent.setup()
    const api = fakeApi([{ type: 'wellness_log', date: TODAY, data: { hub: 'diabetes', glucose_mg_dl: 140, symptoms: ['thirst'] } }])
    mount(<ConditionHub hubKey="thyroid" />)
    await screen.findByRole('button', { name: 'Save check-in' })
    expect(screen.getByRole('checkbox', { name: 'Tiredness' })).not.toBeChecked()
    await user.click(screen.getByRole('radio', { name: 'Energy: 2' }))
    await user.click(screen.getByRole('button', { name: 'Save check-in' }))
    await screen.findByText('Check-in saved.')
    expect(writes(api.calls, 'wellness_log', 'PUT')[0].body.data).toEqual({ hub: 'thyroid', glucose_mg_dl: 140, energy: 2 })
  })

  it('lets the PCOS hub save over a day a new hub tagged, keeping the tag, symptoms and readings', async () => {
    const user = userEvent.setup()
    const api = fakeApi([{ type: 'wellness_log', date: TODAY, data: { hub: 'diabetes', glucose_mg_dl: 140, symptoms: ['thirst'], energy: 3 } }])
    mount(<PcosHub />)
    await screen.findByRole('button', { name: 'Update check-in' })
    await user.click(screen.getByRole('radio', { name: 'Acne: 2' }))
    await user.click(screen.getByRole('button', { name: 'Update check-in' }))
    await screen.findByText('Check-in updated.')
    const data = writes(api.calls, 'wellness_log', 'PUT')[0].body.data
    expect(data).toEqual({ hub: 'diabetes', glucose_mg_dl: 140, symptoms: ['thirst'], energy: 3, acne: 2 })
  })

  it('cleanWellness keeps only valid hub tags and symptoms of the tagged hub; a hub tag alone is not an answer', () => {
    expect(cleanWellness({ hub: 'thyroid', symptoms: ['fatigue', 'fatigue', 'thirst', 'x'] })).toEqual({ hub: 'thyroid', symptoms: ['fatigue'] })
    expect(cleanWellness({ hub: 'nope' as unknown as NewHub, symptoms: ['fatigue'] })).toEqual({})
    expect(cleanWellness({ symptoms: ['fatigue'] })).toEqual({})
    expect(cleanWellness({ hub: 'bp', systolic: 120.5, diastolic: 80 })).toEqual({ hub: 'bp', diastolic: 80 })
    expect(isEmptyWellness({ hub: 'thyroid' })).toBe(true)
    expect(isEmptyWellness({ hub: 'thyroid', symptoms: ['fatigue'] })).toBe(false)
  })
})

describe('guard for unchosen hubs', () => {
  const mountGuard = (conditions: string[]) => {
    signIn(conditions)
    fakeApi()
    mount(
      <ConditionRoute id="thyroid">
        <ConditionHub hubKey="thyroid" />
      </ConditionRoute>,
    )
  }

  it('shows NotFound, naming no condition, to a user who did not choose Thyroid', async () => {
    mountGuard(['Diabetes'])
    expect(await screen.findByRole('heading', { name: 'We could not find that page' })).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/thyroid/i)
    expect(headerFor('/health/thyroid-hub', ['diabetes']).title).toBe('Bloomly')
  })

  it('shows the hub to a user who chose it', async () => {
    mountGuard(['Thyroid'])
    expect(await screen.findByRole('heading', { name: 'Thyroid Hub' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save check-in' })).toBeInTheDocument())
  })
})
