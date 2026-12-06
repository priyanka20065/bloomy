import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { vi } from 'vitest'
import { ToastProvider } from '../components/ui/Toast'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus, type ReactionBus } from '../lib/bunny/reactionBus'
import { addDays, parseISO, todayISO, toISO } from '../lib/dates'
import { mealFromDraft, type MealItem } from '../lib/nutrition'
import { FoodScanner } from '../pages/FoodScanner'
import { NutritionInsights } from '../pages/NutritionInsights'

vi.mock('../lib/imageResize', async (orig) => ({
  ...(await orig<typeof import('../lib/imageResize')>()),
  resizeImage: vi.fn(async () => new Blob(['jpeg-bytes'], { type: 'image/jpeg' })),
}))

interface Call {
  method: string
  url: string
  body: any
  headers: Record<string, string>
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const TWO_ITEMS = {
  provider: 'fake',
  estimate: true,
  notes: 'Rough estimate',
  items: [
    { name: 'Roti', servingLabel: '2 rotis', grams: 80, kcal: 240, protein: 8, carbs: 46, fat: 3, fiber: 5, confidence: 0.9 },
    { name: 'Dal tadka', servingLabel: '1 bowl', grams: 150, kcal: 180, protein: 9, carbs: 24, fat: 5, fiber: 6, confidence: 0.55 },
  ],
}

/** Fake of /api/ai/*, /api/records and the profile. `scan` answers each food-scan call in turn. */
function mockApi(opts: { status?: unknown; scan?: Array<() => Response>; seed?: Record<string, any[]>; profile?: Record<string, unknown> } = {}) {
  const calls: Call[] = []
  const store: Record<string, any[]> = JSON.parse(JSON.stringify(opts.seed ?? {}))
  const scans = [...(opts.scan ?? [])]
  let n = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      const isForm = init?.body instanceof FormData
      calls.push({ method, url, body: isForm ? init!.body : init?.body ? JSON.parse(String(init.body)) : null, headers: (init?.headers ?? {}) as Record<string, string> })
      if (url.endsWith('/api/ai/status')) return opts.status === 'fail' ? Promise.reject(new TypeError('offline')) : json(opts.status ?? { foodScan: true, transcribe: false, chat: false })
      if (url.endsWith('/api/ai/food-scan')) return (scans.shift() ?? (() => json(TWO_ITEMS)))()
      const m = /\/api\/records\/([a-z_]+)(?:\/([^?]+))?/.exec(url)
      const type = m?.[1] ?? ''
      const list = (store[type] ??= [])
      if (method === 'GET') {
        const q = new URL(url, 'http://x').searchParams
        return json(list.filter((r) => (r.date ?? '') >= (q.get('from') ?? '') && (r.date ?? '') <= (q.get('to') ?? '9999')))
      }
      const body = JSON.parse(String(init?.body ?? 'null'))
      const rec = { id: `${type}-${++n}`, type, clientId: body?.clientId ?? null, date: body?.date ?? null, data: body?.data, createdAt: new Date(Date.UTC(2030, 0, 1, 0, 0, n)).toISOString(), updatedAt: '' }
      store[type] = [...list, rec]
      return json(rec)
    }),
  )
  return { calls, writes: (type: string) => calls.filter((c) => c.method === 'POST' && c.url.endsWith(`/api/records/${type}`)), scanCalls: () => calls.filter((c) => c.url.endsWith('/api/ai/food-scan')) }
}

function signIn(profile: Record<string, unknown> | null = null) {
  localStorage.setItem('bloomly.token', 't')
  localStorage.setItem('bloomly.user', JSON.stringify({ id: '1', email: 'e@b.co', name: 'Elena', profile }))
}
const wrap = (ui: ReactNode, bus: ReactionBus = createReactionBus()) =>
  render(
    <MemoryRouter initialEntries={['/nutrition/food-scanner']}>
      <AuthProvider>
        <ToastProvider>
          <BunnyBusProvider bus={bus}>
            <Routes>
              <Route path="/nutrition/food-scanner" element={ui} />
              <Route path="/nutrition/meal-diary" element={<p>diary page</p>} />
            </Routes>
          </BunnyBusProvider>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
const photo = (name = 'meal.jpg', type = 'image/jpeg') => new File(['x'.repeat(50)], name, { type })
const pick = (file: File, id: 'gallery-input' | 'camera-input' = 'gallery-input') => fireEvent.change(screen.getByTestId(id), { target: { files: [file] } })

beforeEach(() => {
  ;(URL as any).createObjectURL = vi.fn(() => 'blob:meal')
  ;(URL as any).revokeObjectURL = vi.fn()
})
afterEach(() => {
  vi.unstubAllGlobals()
  delete (URL as any).createObjectURL
  delete (URL as any).revokeObjectURL
})

describe('Food Scanner', () => {
  it('shows the headline, the three options and the privacy note', async () => {
    signIn()
    mockApi()
    wrap(<FoodScanner />)
    expect(screen.getByText("Snap your meal. Let's understand what's on your plate!")).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Take photo' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Upload from gallery' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Manual entry' })).toBeInTheDocument()
    expect(screen.getByText('Your photo is sent to the AI service for recognition and is not stored by Bloomly.')).toBeInTheDocument()
    const cam = screen.getByTestId('camera-input')
    expect(cam).toHaveAttribute('accept', 'image/*')
    expect(cam).toHaveAttribute('capture', 'environment')
  })

  it('scans a photo, lets the person edit a food, and logs a scan meal', async () => {
    signIn()
    const bus = createReactionBus()
    const react = vi.spyOn(bus, 'react')
    const hold = vi.spyOn(bus, 'hold')
    const api = mockApi()
    wrap(<FoodScanner />, bus)
    await waitFor(() => expect(api.calls.some((c) => c.url.endsWith('/api/ai/status'))).toBe(true))
    pick(photo(), 'camera-input')
    expect(await screen.findByAltText('Your meal photo')).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('What is it? (optional)'), 'home lunch')
    await userEvent.click(screen.getByRole('button', { name: 'Analyse photo' }))

    const list = await screen.findByRole('list', { name: 'Detected foods' })
    expect(hold).toHaveBeenCalledWith('thinking', expect.anything())
    expect(react).toHaveBeenCalledWith('curious', expect.anything())
    expect(within(list).getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getByText(/Confidence 90% \(high\)/)).toBeInTheDocument()
    expect(screen.getByText(/Confidence 55% \(medium\)/)).toBeInTheDocument()
    expect(screen.getByText('Rough estimate')).toBeInTheDocument()
    expect(screen.getByText(/Values are estimates/)).toBeInTheDocument()

    // upload: multipart with the image, hint and meal type, and no JSON content type
    const [scan] = api.scanCalls()
    expect(scan.body).toBeInstanceOf(FormData)
    expect((scan.body as FormData).get('hint')).toBe('home lunch')
    expect((scan.body as FormData).get('image')).toBeInstanceOf(Blob)
    expect((scan.body as FormData).get('mealType')).toMatch(/breakfast|lunch|dinner|snack/)
    expect(Object.keys(scan.headers).map((h) => h.toLowerCase())).not.toContain('content-type')

    // edit: rename Dal tadka, double the roti
    await userEvent.clear(screen.getByLabelText('Name of Dal tadka'))
    await userEvent.type(screen.getByLabelText('Name of food'), 'Moong dal')
    const servings = screen.getByLabelText('Servings of Roti')
    await userEvent.clear(servings)
    await userEvent.type(servings, '2')
    expect(screen.getByTestId('scan-total')).toHaveTextContent('~660 kcal')

    await userEvent.selectOptions(screen.getByLabelText('Log to'), 'dinner')
    await userEvent.click(screen.getByRole('button', { name: /Confirm & log to dinner/ }))
    await waitFor(() => expect(api.writes('meal')).toHaveLength(1))
    const data = api.writes('meal')[0].body.data
    expect(data).toMatchObject({ mealType: 'dinner', source: 'scan', kcal: 660 })
    expect(data.items).toHaveLength(2)
    expect(data.items.map((i: MealItem) => i.name)).toEqual(['Roti', 'Moong dal'])
    expect(data.items[0]).toMatchObject({ servings: 2, kcal: 480, grams: 160 })
    expect(api.writes('meal')[0].body.date).toBe(todayISO())
    expect(react).toHaveBeenCalledWith('eating', expect.anything())
    expect(await screen.findByText('Logged to dinner')).toBeInTheDocument()
  })

  it('swaps a detected food for a database match and removes another', async () => {
    signIn()
    const api = mockApi()
    wrap(<FoodScanner />)
    pick(photo())
    await userEvent.click(await screen.findByRole('button', { name: 'Analyse photo' }))
    await screen.findByRole('list', { name: 'Detected foods' })
    await userEvent.click(screen.getByRole('button', { name: /Swap Roti for a database match/ }))
    const box = screen.getByRole('combobox', { name: /Database match for Roti/ })
    await userEvent.click(within(screen.getByRole('listbox', { name: /Database match for Roti results/ })).getAllByRole('option')[0])
    await userEvent.click(screen.getByRole('button', { name: 'Remove Dal tadka' }))
    expect(box).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Confirm & log/ }))
    await waitFor(() => expect(api.writes('meal')).toHaveLength(1))
    const data = api.writes('meal')[0].body.data
    expect(data.items).toHaveLength(1)
    expect(data.items[0].foodId).toBeTruthy()
    expect(data.source).toBe('scan')
  })

  it('falls back to the database and manual entry when AI is not switched on (status false)', async () => {
    signIn()
    const api = mockApi({ status: { foodScan: false, transcribe: false, chat: false } })
    wrap(<FoodScanner />)
    expect(await screen.findByText("AI food recognition isn't switched on yet")).toBeInTheDocument()
    pick(photo())
    expect(await screen.findByAltText('Your meal photo')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Analyse/ })).not.toBeInTheDocument()
    expect(screen.queryByText(/is sent to the AI service/)).not.toBeInTheDocument()
    const box = screen.getByRole('combobox', { name: 'Add a food from the database' })
    await userEvent.type(box, 'dal tad')
    await userEvent.keyboard('{Enter}')
    await userEvent.click(screen.getByRole('button', { name: /Confirm & log/ }))
    await waitFor(() => expect(api.writes('meal')).toHaveLength(1))
    expect(api.writes('meal')[0].body.data).toMatchObject({ source: 'database', name: 'Dal tadka' })
    expect(api.scanCalls()).toHaveLength(0)
  })

  it('shows the same fallback when the server answers 503 ai_disabled', async () => {
    signIn()
    mockApi({ scan: [() => json({ error: 'AI food recognition is not set up yet', code: 'ai_disabled' }, 503)] })
    wrap(<FoodScanner />)
    pick(photo())
    await userEvent.click(await screen.findByRole('button', { name: 'Analyse photo' }))
    expect(await screen.findByText("AI food recognition isn't switched on yet")).toBeInTheDocument()
    expect(screen.getByAltText('Your meal photo')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Add a food from the database' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows an error with retry on 502, keeps the fallback, and retry succeeds', async () => {
    signIn()
    const api = mockApi({ scan: [() => json({ error: 'The AI service could not analyse this photo. Please try again.', code: 'ai_failed' }, 502), () => json(TWO_ITEMS)] })
    wrap(<FoodScanner />)
    pick(photo())
    await userEvent.click(await screen.findByRole('button', { name: 'Analyse photo' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('could not analyse this photo')
    expect(screen.getByRole('combobox', { name: 'Add a food from the database' })).toBeInTheDocument()
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('list', { name: 'Detected foods' })).toBeInTheDocument()
    expect(api.scanCalls()).toHaveLength(2)
  })

  it('shows the rate limit message and survives a network failure', async () => {
    signIn()
    mockApi({ scan: [() => json({ error: 'You have reached the hourly limit for photo scans. Please try again later.', code: 'rate_limited' }, 429), () => Promise.reject(new TypeError('offline')) as never] })
    wrap(<FoodScanner />)
    pick(photo())
    await userEvent.click(await screen.findByRole('button', { name: 'Analyse photo' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('hourly limit')
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Cannot reach the server'))
  })

  it('still lets the person try when the status check itself fails', async () => {
    signIn()
    mockApi({ status: 'fail' })
    wrap(<FoodScanner />)
    pick(photo())
    expect(await screen.findByRole('button', { name: 'Analyse photo' })).toBeInTheDocument()
  })

  it('rejects files that are not JPEG, PNG or WebP and never calls the scanner', async () => {
    signIn()
    const api = mockApi()
    wrap(<FoodScanner />)
    pick(photo('notes.txt', 'text/plain'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Please choose a JPEG, PNG or WebP photo.')
    expect(screen.queryByAltText('Your meal photo')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Analyse photo' })).not.toBeInTheDocument()
    expect(api.scanCalls()).toHaveLength(0)
  })

  it('does not save when a food has no name', async () => {
    signIn()
    const api = mockApi()
    wrap(<FoodScanner />)
    pick(photo())
    await userEvent.click(await screen.findByRole('button', { name: 'Analyse photo' }))
    await screen.findByRole('list', { name: 'Detected foods' })
    await userEvent.clear(screen.getByLabelText('Name of Roti'))
    await userEvent.click(screen.getByRole('button', { name: /Confirm & log/ }))
    expect(await screen.findByText('Every food needs a name.')).toBeInTheDocument()
    expect(api.writes('meal')).toHaveLength(0)
  })

  it('Manual entry opens the meal diary editor', async () => {
    signIn()
    mockApi()
    wrap(<FoodScanner />)
    await userEvent.click(screen.getByRole('button', { name: 'Manual entry' }))
    expect(await screen.findByText('diary page')).toBeInTheDocument()
  })
})

// ---------- Nutrition Insights ----------
const today = todayISO()
const day = (n: number) => toISO(addDays(parseISO(today), n))
const rice: MealItem = { name: 'Plain rice', servings: 1, kcal: 300, protein: 6, carbs: 60, fat: 2, fiber: 1 }
const mealRec = (id: string, date: string, extra: Record<string, unknown> = {}) => ({
  id,
  type: 'meal',
  clientId: null,
  date,
  data: { ...mealFromDraft({ mealType: 'lunch', source: 'manual', items: [rice] }), ...extra },
  createdAt: '',
  updatedAt: '',
})
const waterRec = (id: string, date: string, ml: number) => ({ id, type: 'water', clientId: null, date, data: { ml }, createdAt: '', updatedAt: '' })

describe('Nutrition Insights', () => {
  const view = () =>
    render(
      <MemoryRouter initialEntries={['/nutrition/nutrition-insights']}>
        <AuthProvider>
          <ToastProvider>
            <BunnyBusProvider bus={createReactionBus()}>
              <NutritionInsights />
            </BunnyBusProvider>
          </ToastProvider>
        </AuthProvider>
      </MemoryRouter>,
    )

  it('shows an empty state with no logs', async () => {
    signIn()
    mockApi()
    view()
    expect(await screen.findByText('Not enough to show yet')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open the meal diary' })).toHaveAttribute('href', '/nutrition/meal-diary')
  })

  it('computes real averages, notes, timing, foods and hydration from seeded records', async () => {
    signIn({ goals: ['PCOS care'], conditions: [] })
    mockApi({
      seed: {
        meal: [0, -1, -2, -3, -4].map((n, i) => mealRec(`m${i}`, day(n), { time: '22:00' })),
        water: [waterRec('w1', day(0), 2500), waterRec('w2', day(-1), 2200), waterRec('w3', day(-2), 2300), waterRec('w4', day(-3), 600)],
      },
    })
    view()
    const notes = await screen.findByRole('region', { name: 'Insights' })
    expect(within(notes).getByText(/Fibre averaged about 1 g a day over 5 logged days/)).toBeInTheDocument()
    expect(within(notes).getByText(/5 of your 5 timed meals were at or after 9 pm/)).toBeInTheDocument()
    expect(within(notes).getByText(/General wellness tip for your PCOS goal/)).toBeInTheDocument()
    expect(within(notes).queryByText(/liver-friendly/)).not.toBeInTheDocument()

    const avg = screen.getByRole('region', { name: 'Daily averages' })
    expect(within(avg).getByText(/~300 kcal of ~1800 kcal \(17%\)/)).toBeInTheDocument()
    expect(within(avg).getByText('5 logged days')).toBeInTheDocument()

    const split = screen.getByRole('img', { name: /Calories from protein 9%, carbs 85%, fat 6%/ })
    expect(split).toBeInTheDocument()

    const timing = screen.getByRole('region', { name: 'Meal timing' })
    expect(within(timing).getByText(/5 of 5 timed meals were at or after 9 pm/)).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Most logged foods' })).getByText('Plain rice')).toBeInTheDocument()
    expect(screen.getByTestId('water-met')).toHaveTextContent('Goal reached on 3 of 7 days')
    expect(screen.getByRole('figure', { name: /Average calories by weekday/ })).toBeInTheDocument()

    // 30 days uses the same records
    await userEvent.click(screen.getByRole('radio', { name: 'Last 30 days' }))
    expect(screen.getByTestId('water-met')).toHaveTextContent('of 30 days')
  })

  it('says how many more days are needed when there are too few', async () => {
    signIn({ goals: ['PCOS care'] })
    mockApi({ seed: { meal: [mealRec('a', day(0)), mealRec('b', day(-1))] } })
    view()
    expect(await screen.findByText(/Notes appear after 4 logged days/)).toBeInTheDocument()
    expect(screen.queryByText(/General wellness tip/)).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Daily averages' })).toBeInTheDocument()
  })

  it('shows an error with retry when records cannot be loaded', async () => {
    signIn()
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: 'boom' }, 500)))
    view()
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load your logs')
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })
})

