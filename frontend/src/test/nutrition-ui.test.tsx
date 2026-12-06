import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { vi } from 'vitest'
import { NutritionCard } from '../components/home/HomeSections'
import { ToastProvider } from '../components/ui/Toast'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { addDays, parseISO, todayISO, toISO } from '../lib/dates'
import { Hydration } from '../pages/Hydration'
import { MealDiary } from '../pages/MealDiary'
import { Nutrition } from '../pages/Nutrition'
import { foodById } from '../data/foods'
import { itemFromFood, mealFromDraft, type MealDraft } from '../lib/nutrition'

interface Call {
  method: string
  url: string
  body: Record<string, any> | null
}

/** Stateful fake of /api/records and PATCH /api/me/profile. */
function mockApi(seed: Record<string, any[]> = {}, profile: Record<string, unknown> = {}) {
  const calls: Call[] = []
  const store: Record<string, any[]> = JSON.parse(JSON.stringify(seed))
  let n = 0
  let prof = { ...profile }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      const body = init?.body ? JSON.parse(String(init.body)) : null
      calls.push({ method, url, body })
      const user = () => ({ id: '1', email: 'e@b.co', name: 'Elena', profile: prof })
      if (url.includes('/api/me/profile')) {
        prof = { ...prof, ...body }
        return new Response(JSON.stringify(user()), { status: 200 })
      }
      const m = /\/api\/records\/([a-z_]+)(?:\/([^?]+))?/.exec(url)
      const type = m?.[1] ?? ''
      const list = (store[type] ??= [])
      if (method === 'GET') {
        const q = new URL(url, 'http://x').searchParams
        const from = q.get('from') ?? ''
        const to = q.get('to') ?? '9999'
        return new Response(JSON.stringify(list.filter((r) => (r.date ?? '') >= from && (r.date ?? '') <= to)), { status: 200 })
      }
      if (method === 'DELETE') {
        store[type] = list.filter((r) => r.id !== m?.[2])
        return new Response(null, { status: 204 })
      }
      const id = m?.[2] ?? `${type}-new-${++n}`
      const rec = { id, type, clientId: body?.clientId ?? null, date: body?.date ?? null, data: body?.data, createdAt: new Date(Date.UTC(2030, 0, 1, 0, 0, n + 1)).toISOString(), updatedAt: '' }
      store[type] = method === 'PUT' ? list.map((r) => (r.id === id ? rec : r)) : [...list, rec]
      return new Response(JSON.stringify(rec), { status: 200 })
    }),
  )
  return { calls, store, writes: (method: string, type: string) => calls.filter((c) => c.method === method && new RegExp(`/api/records/${type}(/|$)`).test(c.url)) }
}

function signIn(profile: Record<string, unknown> | null = null) {
  localStorage.setItem('bloomly.token', 't')
  localStorage.setItem('bloomly.user', JSON.stringify({ id: '1', email: 'e@b.co', name: 'Elena Rose', profile }))
}

const wrap = (ui: ReactNode, entry: Parameters<typeof MemoryRouter>[0]['initialEntries'] = ['/'], bus = createReactionBus()) =>
  render(
    <MemoryRouter initialEntries={entry}>
      <AuthProvider>
        <ToastProvider>
          <BunnyBusProvider bus={bus}>{ui}</BunnyBusProvider>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  )

const today = todayISO()
const yesterday = toISO(addDays(parseISO(today), -1))
const rec = (type: string, id: string, date: string, data: unknown, createdAt = '') => ({ id, type, clientId: null, date, data, createdAt, updatedAt: '' })
const mealRec = (id: string, date: string, draft: MealDraft) => rec('meal', id, date, mealFromDraft(draft))
const dal = (servings = 1) => itemFromFood(foodById('dal-tadka')!, servings)

afterEach(() => vi.unstubAllGlobals())

describe('Meal Diary', () => {
  it('adds a food found by search (keyboard) and saves it as a database meal', async () => {
    signIn()
    const api = mockApi()
    wrap(<MealDiary />)
    await screen.findByRole('heading', { name: 'Today' })
    await userEvent.click(screen.getByRole('button', { name: 'Add food to Lunch' }))
    const dialog = await screen.findByRole('dialog')
    const box = within(dialog).getByRole('combobox', { name: /Search the food database/ })
    expect(box).toHaveAttribute('aria-expanded', 'false')
    await userEvent.type(box, 'dal tad')
    expect(box).toHaveAttribute('aria-expanded', 'true')
    const options = within(within(dialog).getByRole('listbox')).getAllByRole('option')
    expect(options[0]).toHaveTextContent('Dal tadka')
    expect(options[0]).toHaveAttribute('aria-selected', 'true')
    await userEvent.keyboard('{Enter}')
    expect(within(dialog).getByTestId('editor-total')).toHaveTextContent('~180 kcal')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save meal' }))
    await waitFor(() => expect(api.writes('POST', 'meal')).toHaveLength(1))
    const data = api.writes('POST', 'meal')[0].body!.data
    expect(api.writes('POST', 'meal')[0].body!.date).toBe(today)
    expect(data).toMatchObject({ mealType: 'lunch', name: 'Dal tadka', kcal: 180, source: 'database' })
    expect(data.items).toHaveLength(1)
    expect(data.items[0]).toMatchObject({ foodId: 'dal-tadka', servings: 1, kcal: 180, protein: 9 })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByTestId('kcal-total')).toHaveTextContent('180')
    expect(within(screen.getByRole('region', { name: 'Lunch' })).getByText('Dal tadka')).toBeInTheDocument()
  })

  it('moves through the list with arrow keys, closes with Escape and says when nothing matches', async () => {
    signIn()
    mockApi()
    wrap(<MealDiary />)
    await screen.findByRole('heading', { name: 'Today' })
    await userEvent.click(screen.getByRole('button', { name: 'Add food to Dinner' }))
    const box = await screen.findByRole('combobox', { name: /Search the food database/ })
    await userEvent.type(box, 'roti')
    await userEvent.keyboard('{ArrowDown}')
    const opts = within(screen.getByRole('listbox')).getAllByRole('option')
    expect(opts[1]).toHaveAttribute('aria-selected', 'true')
    expect(box).toHaveAttribute('aria-activedescendant', opts[1].id)
    await userEvent.keyboard('{Escape}')
    expect(box).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await userEvent.clear(box)
    await userEvent.type(box, 'zzzqqq')
    expect(screen.getByText(/No match for/)).toBeInTheDocument()
  })

  it('adds a manual food, validates the form and saves source manual', async () => {
    signIn()
    const api = mockApi()
    wrap(<MealDiary />)
    await screen.findByRole('heading', { name: 'Today' })
    await userEvent.click(screen.getByRole('button', { name: 'Add food to Breakfast' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save meal' }))
    expect(within(dialog).getByText('Add at least one food.')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByText('Add a food by hand'))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add to meal' }))
    expect(within(dialog).getByText('Give the food a name')).toBeInTheDocument()
    expect(within(dialog).getByText(/Calories are required/)).toBeInTheDocument()
    await userEvent.type(within(dialog).getByLabelText('Food name'), 'Mum’s thepla')
    await userEvent.type(within(dialog).getByLabelText('Calories (kcal)'), '9999')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add to meal' }))
    expect(within(dialog).getByText(/Calories must be between 0 and 5000/)).toBeInTheDocument()
    await userEvent.clear(within(dialog).getByLabelText('Calories (kcal)'))
    await userEvent.type(within(dialog).getByLabelText('Calories (kcal)'), '220')
    await userEvent.type(within(dialog).getByLabelText('Protein (g)'), '6.5')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add to meal' }))
    expect(within(dialog).getByDisplayValue('Mum’s thepla')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save meal' }))
    await waitFor(() => expect(api.writes('POST', 'meal')).toHaveLength(1))
    expect(api.writes('POST', 'meal')[0].body!.data).toMatchObject({ mealType: 'breakfast', name: 'Mum’s thepla', kcal: 220, protein: 6.5, source: 'manual' })
  })

  it('edits servings and a food name, then saves with a PUT', async () => {
    signIn()
    const api = mockApi({ meal: [mealRec('m1', today, { mealType: 'lunch', items: [dal()], source: 'database' })] })
    wrap(<MealDiary />)
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Dal tadka' }))
    const dialog = await screen.findByRole('dialog')
    const servings = within(dialog).getByRole('spinbutton', { name: 'Servings of Dal tadka' })
    await userEvent.clear(servings)
    await userEvent.type(servings, '2')
    expect(within(dialog).getByTestId('editor-total')).toHaveTextContent('~360 kcal')
    await userEvent.click(within(dialog).getByRole('button', { name: 'More servings of Dal tadka' }))
    expect(within(dialog).getByTestId('editor-total')).toHaveTextContent('~450 kcal')
    fireEvent.change(servings, { target: { value: '30' } })
    expect(within(dialog).getByText(/Servings must be between 0.25 and 20/)).toBeInTheDocument()
    fireEvent.change(servings, { target: { value: '2' } })
    const name = within(dialog).getByDisplayValue('Dal tadka')
    await userEvent.clear(name)
    await userEvent.type(name, 'Dal tadka (home)')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(api.writes('PUT', 'meal')).toHaveLength(1))
    const sent = api.writes('PUT', 'meal')[0]
    expect(sent.url).toMatch(/meal\/m1$/)
    expect(sent.body!.data.items[0]).toMatchObject({ foodId: 'dal-tadka', name: 'Dal tadka (home)', servings: 2, kcal: 360 })
    expect(sent.body!.data.kcal).toBe(360)
    await waitFor(() => expect(screen.getByTestId('kcal-total')).toHaveTextContent('360'))
  })

  it('removes a food from a meal inside the editor', async () => {
    signIn()
    const roti = itemFromFood(foodById('roti')!, 2)
    const api = mockApi({ meal: [mealRec('m1', today, { mealType: 'dinner', items: [dal(), roti], source: 'database' })] })
    wrap(<MealDiary />)
    await userEvent.click(await screen.findByRole('button', { name: /^Edit Dal tadka, Roti/ }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove Dal tadka' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(api.writes('PUT', 'meal')).toHaveLength(1))
    expect(api.writes('PUT', 'meal')[0].body!.data).toMatchObject({ kcal: 208, name: 'Roti / Phulka' })
  })

  it('deletes a meal after confirmation', async () => {
    signIn()
    const api = mockApi({ meal: [mealRec('m1', today, { mealType: 'lunch', items: [dal()], source: 'database' })] })
    wrap(<MealDiary />)
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Dal tadka' }))
    expect(api.writes('DELETE', 'meal')).toHaveLength(0)
    await userEvent.click(screen.getByRole('button', { name: 'Confirm delete Dal tadka' }))
    await waitFor(() => expect(api.writes('DELETE', 'meal')).toHaveLength(1))
    await waitFor(() => expect(screen.queryByText('Dal tadka')).not.toBeInTheDocument())
    expect(screen.getByTestId('kcal-total')).toHaveTextContent('0')
  })

  it('navigates days: previous, next, date picker, back to today', async () => {
    signIn()
    mockApi({ meal: [mealRec('m1', today, { mealType: 'lunch', items: [dal()], source: 'database' }), mealRec('m2', yesterday, { mealType: 'breakfast', items: [itemFromFood(foodById('poha')!)], source: 'database' })] })
    wrap(<MealDiary />)
    await screen.findByText('Dal tadka')
    expect(screen.getByRole('button', { name: 'Next day' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Previous day' }))
    expect(screen.getByTestId('day-label')).not.toHaveTextContent('Today')
    expect(await screen.findByText('Poha')).toBeInTheDocument()
    expect(screen.queryByText('Dal tadka', { selector: 'p' })).not.toBeInTheDocument()
    expect(screen.getByTestId('kcal-total')).toHaveTextContent('250')
    await userEvent.click(screen.getByRole('button', { name: 'Next day' }))
    expect(screen.getByTestId('day-label')).toHaveTextContent('Today')
    fireEvent.change(screen.getByLabelText('Pick a date'), { target: { value: yesterday } })
    expect(screen.getByTestId('kcal-total')).toHaveTextContent('250')
    fireEvent.change(screen.getByLabelText('Pick a date'), { target: { value: toISO(addDays(parseISO(today), 3)) } })
    expect(screen.getByTestId('kcal-total')).toHaveTextContent('250')
    await userEvent.click(screen.getByRole('button', { name: 'Back to today' }))
    expect(screen.getByTestId('day-label')).toHaveTextContent('Today')
  })

  it('logs on the day being viewed', async () => {
    signIn()
    const api = mockApi()
    wrap(<MealDiary />)
    await screen.findByRole('heading', { name: 'Today' })
    await userEvent.click(screen.getByRole('button', { name: 'Previous day' }))
    await userEvent.click(screen.getByRole('button', { name: 'Add food to Snacks' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByRole('combobox', { name: /Search the food database/ }), 'apple{Enter}')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save meal' }))
    await waitFor(() => expect(api.writes('POST', 'meal')).toHaveLength(1))
    expect(api.writes('POST', 'meal')[0].body!.date).toBe(yesterday)
    expect(api.writes('POST', 'meal')[0].body!.data.mealType).toBe('snack')
  })

  it('quick-adds a frequent food in one click and a searched food from the side panel', async () => {
    signIn()
    const poha = () => mealRec(`p${Math.random()}`, today, { mealType: 'breakfast', items: [itemFromFood(foodById('poha')!)], source: 'database' })
    const api = mockApi({ meal: [poha(), poha(), mealRec('x', yesterday, { mealType: 'lunch', items: [dal()], source: 'database' })] })
    wrap(<MealDiary />)
    const chips = await screen.findByLabelText('Recent and frequent foods')
    expect(within(chips).getAllByRole('button')[0]).toHaveTextContent('Poha')
    await userEvent.selectOptions(screen.getByLabelText('Add to'), 'dinner')
    await userEvent.click(within(chips).getByRole('button', { name: /Quick add Poha to Dinner/ }))
    await waitFor(() => expect(api.writes('POST', 'meal')).toHaveLength(1))
    expect(api.writes('POST', 'meal')[0].body!.data).toMatchObject({ mealType: 'dinner', kcal: 250, source: 'database' })
    await userEvent.type(screen.getByRole('combobox', { name: 'Find a food' }), 'banana{Enter}')
    await waitFor(() => expect(api.writes('POST', 'meal')).toHaveLength(2))
    expect(api.writes('POST', 'meal')[1].body!.data.items[0].foodId).toBe('banana')
  })

  it('shows the last 7 days and opens a day from the list', async () => {
    signIn()
    mockApi({ meal: [mealRec('m2', yesterday, { mealType: 'breakfast', items: [itemFromFood(foodById('poha')!)], source: 'database' })] })
    wrap(<MealDiary />)
    const week = await screen.findByRole('region', { name: 'Last 7 days' })
    expect(within(week).getAllByRole('listitem')).toHaveLength(7)
    expect(within(week).getByText(/~250 kcal · 1 meal/)).toBeInTheDocument()
    await userEvent.click(within(week).getByText(/~250 kcal/))
    expect(screen.getByTestId('kcal-total')).toHaveTextContent('250')
    expect(screen.getByRole('figure', { name: /Calories per day \(estimated\)/ })).toBeInTheDocument()
  })

  it('labels every number as an estimate and uses the profile calorie target', async () => {
    signIn({ calorieTargetKcal: 2000 })
    mockApi()
    wrap(<MealDiary />)
    await screen.findByRole('heading', { name: 'Today' })
    expect(screen.getAllByText(/estimate/i).length).toBeGreaterThan(1)
    expect(screen.getByText(/of about 2,000 kcal \(estimate\)/)).toBeInTheDocument()
  })

  it('shows an error with retry when the backend is down', async () => {
    signIn()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'down' }), { status: 500 })))
    wrap(<MealDiary />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load your meals')
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('opens the editor on a scanner draft passed in router state (Part B hook)', async () => {
    signIn()
    const api = mockApi()
    const draft: MealDraft = { mealType: 'dinner', source: 'scan', items: [{ name: 'Scanned thali', servings: 1, kcal: 640, protein: 20, carbs: 80, fat: 25, fiber: 9 }] }
    wrap(<MealDiary />, [{ pathname: '/nutrition/meal-diary', state: { draft } }])
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByDisplayValue('Scanned thali')).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Meal')).toHaveValue('dinner')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save meal' }))
    await waitFor(() => expect(api.writes('POST', 'meal')).toHaveLength(1))
    expect(api.writes('POST', 'meal')[0].body!.data).toMatchObject({ source: 'scan', kcal: 640, mealType: 'dinner' })
  })

  it('ignores a malformed draft and opens the search prefilled from ?q=', async () => {
    signIn()
    mockApi()
    wrap(<MealDiary />, [{ pathname: '/nutrition/meal-diary', search: '?q=idli', state: { draft: { mealType: 'nope' } } }])
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('combobox', { name: /Search the food database/ })).toHaveValue('idli')
    expect(within(within(dialog).getByRole('listbox')).getAllByRole('option')[0]).toHaveTextContent('Idli')
  })
})

describe('Hydration', () => {
  const water = (id: string, ml: number, createdAt = '') => rec('water', id, today, { ml }, createdAt)

  it('logs a glass, shows progress and fires drinking, then celebrating when the goal is first reached', async () => {
    signIn({ waterGoalMl: 1250 })
    const api = mockApi({ water: [water('w1', 1000)] })
    const bus = createReactionBus()
    const react = vi.spyOn(bus, 'react')
    wrap(<Hydration />, ['/'], bus)
    await waitFor(() => expect(screen.getByTestId('hydration-total')).toHaveTextContent('1,000'))
    expect(screen.getByRole('img', { name: /80% full/ })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Add a glass \(250 ml\)/ }))
    expect(react.mock.calls.map((c) => c[0])).toEqual(['drinking', 'celebrating'])
    await waitFor(() => expect(screen.getByTestId('hydration-total')).toHaveTextContent('1,250'))
    expect(api.writes('POST', 'water')[0].body).toMatchObject({ date: today, data: { ml: 250 } })
    expect(screen.getByRole('img', { name: /100% full/ })).toBeInTheDocument()
    expect(screen.getByText(/Goal reached today/)).toBeInTheDocument()
    // a log after the goal is reached only drinks
    react.mockClear()
    await userEvent.click(screen.getByRole('button', { name: /Add a glass/ }))
    expect(react.mock.calls.map((c) => c[0])).toEqual(['drinking'])
  })

  it('does not celebrate before the goal', async () => {
    signIn()
    mockApi()
    const bus = createReactionBus()
    const react = vi.spyOn(bus, 'react')
    wrap(<Hydration />, ['/'], bus)
    await waitFor(() => expect(screen.getByTestId('hydration-total')).toHaveTextContent('0'))
    await userEvent.click(screen.getByRole('button', { name: /Add a glass/ }))
    expect(react.mock.calls.map((c) => c[0])).toEqual(['drinking'])
  })

  it('logs a custom amount with validation', async () => {
    signIn()
    const api = mockApi()
    wrap(<Hydration />)
    const field = await screen.findByLabelText('Custom amount (ml)')
    await userEvent.click(screen.getByRole('button', { name: 'Add amount' }))
    expect(screen.getByText('Enter an amount in ml')).toBeInTheDocument()
    await userEvent.type(field, '9000')
    await userEvent.click(screen.getByRole('button', { name: 'Add amount' }))
    expect(screen.getByText(/Amount must be between 1 and 5000/)).toBeInTheDocument()
    expect(api.writes('POST', 'water')).toHaveLength(0)
    await userEvent.clear(field)
    await userEvent.type(field, '330')
    await userEvent.click(screen.getByRole('button', { name: 'Add amount' }))
    await waitFor(() => expect(api.writes('POST', 'water')).toHaveLength(1))
    expect(api.writes('POST', 'water')[0].body!.data).toEqual({ ml: 330 })
    await waitFor(() => expect(screen.getByTestId('hydration-total')).toHaveTextContent('330'))
  })

  it('undoes the last entry and deletes a chosen entry', async () => {
    signIn()
    const api = mockApi({ water: [water('w1', 500, '2025-01-01T08:00:00Z'), water('w2', 250, '2025-01-01T09:00:00Z'), water('w3', 300, '2025-01-01T10:00:00Z')] })
    wrap(<Hydration />)
    await waitFor(() => expect(screen.getByTestId('hydration-total')).toHaveTextContent('1,050'))
    await userEvent.click(screen.getByRole('button', { name: 'Undo last' }))
    await waitFor(() => expect(api.writes('DELETE', 'water')).toHaveLength(1))
    expect(api.writes('DELETE', 'water')[0].url).toMatch(/water\/w3$/)
    await waitFor(() => expect(screen.getByTestId('hydration-total')).toHaveTextContent('750'))
    await userEvent.click(screen.getByRole('button', { name: 'Delete 500 ml entry' }))
    await waitFor(() => expect(screen.getByTestId('hydration-total')).toHaveTextContent('250'))
    expect(api.writes('DELETE', 'water')[1].url).toMatch(/water\/w1$/)
  })

  it('disables undo when nothing is logged', async () => {
    signIn()
    mockApi()
    wrap(<Hydration />)
    await screen.findByText(/No water logged yet today/)
    expect(screen.getByRole('button', { name: 'Undo last' })).toBeDisabled()
  })

  it('edits the daily goal with a PATCH and rejects out-of-range values', async () => {
    signIn({ waterGoalMl: 2200 })
    const api = mockApi({}, { waterGoalMl: 2200 })
    wrap(<Hydration />)
    const field = await screen.findByLabelText('Daily goal (ml)')
    expect(field).toHaveValue('2200')
    await userEvent.clear(field)
    await userEvent.type(field, '100')
    await userEvent.click(screen.getByRole('button', { name: 'Save goal' }))
    expect(screen.getByText(/Daily goal must be between 500 and 6000/)).toBeInTheDocument()
    expect(api.calls.some((c) => c.method === 'PATCH')).toBe(false)
    await userEvent.clear(field)
    await userEvent.type(field, '2750')
    await userEvent.click(screen.getByRole('button', { name: 'Save goal' }))
    await waitFor(() => expect(api.calls.find((c) => c.method === 'PATCH')?.body).toEqual({ waterGoalMl: 2750 }))
    expect(await screen.findByText('Goal saved')).toBeInTheDocument()
    expect(screen.getByText(/\/ 2,750 ml/)).toBeInTheDocument()
  })

  it('shows a server error from a rejected goal', async () => {
    signIn()
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init?: RequestInit) => (init?.method === 'PATCH' ? new Response(JSON.stringify({ error: 'waterGoalMl must be a whole number between 500 and 6000' }), { status: 400 }) : new Response('[]', { status: 200 }))))
    wrap(<Hydration />)
    const field = await screen.findByLabelText('Daily goal (ml)')
    await userEvent.clear(field)
    await userEvent.type(field, '1500')
    await userEvent.click(screen.getByRole('button', { name: 'Save goal' }))
    expect(await screen.findByText(/whole number between 500 and 6000/)).toBeInTheDocument()
  })

  it('saves the reminder schedule to the profile and says notifications come later', async () => {
    signIn()
    const api = mockApi()
    wrap(<Hydration />)
    await screen.findByRole('region', { name: 'Reminders' })
    expect(screen.getByText(/remind you while the app is open once you turn on reminders in Reminders settings/)).toBeInTheDocument()
    await userEvent.click(screen.getByLabelText('Remind me to drink water'))
    await userEvent.selectOptions(screen.getByLabelText('Remind me every'), '120')
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '09:00' } })
    fireEvent.change(screen.getByLabelText('Until'), { target: { value: '20:30' } })
    await userEvent.click(screen.getByRole('button', { name: 'Save schedule' }))
    await waitFor(() => expect(api.calls.find((c) => c.method === 'PATCH')?.body).toEqual({ waterReminders: { enabled: true, everyMin: 120, from: '09:00', to: '20:30' } }))
  })

  it('rejects a reminder window that ends before it starts', async () => {
    signIn()
    const api = mockApi()
    wrap(<Hydration />)
    await screen.findByRole('region', { name: 'Reminders' })
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '22:00' } })
    await userEvent.click(screen.getByRole('button', { name: 'Save schedule' }))
    expect(screen.getByText('Start time must be before end time.')).toBeInTheDocument()
    expect(api.calls.some((c) => c.method === 'PATCH')).toBe(false)
  })

  it('shows 14 days of history with goal-met markers and a gentle streak message', async () => {
    signIn({ waterGoalMl: 1000 })
    const d = (n: number) => toISO(addDays(parseISO(today), -n))
    mockApi({ water: [rec('a', 'a', today, { ml: 1000 }), rec('b', 'b', d(1), { ml: 1200 }), rec('c', 'c', d(2), { ml: 400 }), rec('d', 'd', d(20), { ml: 5000 })] })
    wrap(<Hydration />)
    const hist = await screen.findByRole('region', { name: 'History' })
    expect(within(hist).getAllByRole('listitem')).toHaveLength(14)
    expect(within(hist).getAllByText('Goal met')).toHaveLength(2)
    expect(screen.getByTestId('streak')).toHaveTextContent('2 days in a row')
  })

  it('never uses punishing wording when there is no streak', async () => {
    signIn()
    mockApi()
    wrap(<Hydration />)
    const s = await screen.findByTestId('streak')
    expect(s).toHaveTextContent(/new streak starts/i)
    expect(s.textContent).not.toMatch(/broke|lost|failed|missed/i)
  })

  it('shows an error state with retry when water cannot be loaded', async () => {
    signIn()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'down' }), { status: 500 })))
    wrap(<Hydration />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load your water log')
  })

  it('fills the bottle with transform only', async () => {
    signIn({ waterGoalMl: 2000 })
    mockApi({ water: [water('w1', 500)] })
    wrap(<Hydration />)
    const fill = await screen.findByTestId('bottle-fill')
    expect(fill.style.transform).toBe('translateY(75%)')
    expect(fill.className).toContain('motion-reduce:transition-none')
    expect(fill.style.height).toBe('')
  })
})

describe('Nutrition tab and Home', () => {
  it('shows real meals for today instead of sample data, with estimate labels', async () => {
    signIn()
    mockApi({ meal: [mealRec('m1', today, { mealType: 'breakfast', items: [itemFromFood(foodById('poha')!)], source: 'database' })] })
    wrap(<Nutrition />)
    const diary = await screen.findByRole('region', { name: "Today's meal diary" })
    expect(await within(diary).findByText('Poha')).toBeInTheDocument()
    expect(within(diary).getByText(/250 \/ ~1,800 kcal \(est\.\)/)).toBeInTheDocument()
    expect(within(diary).getByText('+ Log dinner')).toBeInTheDocument()
    expect(screen.queryByText(/Warm Cinnamon Chia/)).not.toBeInTheDocument()
  })

  it('Indian food chips open the diary search prefilled', async () => {
    signIn()
    mockApi()
    wrap(
      <>
        <Nutrition />
        <MealDiary />
      </>,
      ['/nutrition'],
    )
    const chip = await screen.findByRole('link', { name: /Search the food database for Poha/ })
    expect(chip).toHaveAttribute('href', '/nutrition/meal-diary?q=poha')
  })

  it('keeps the sample scan as a labelled illustration that cannot be logged, and Snap goes to the scanner', async () => {
    signIn()
    const api = mockApi()
    wrap(
      <Routes>
        <Route path="/nutrition" element={<Nutrition />} />
        <Route path="/nutrition/food-scanner" element={<p>scanner page</p>} />
      </Routes>,
      ['/nutrition'],
    )
    expect(screen.queryByRole('button', { name: /Confirm & log/ })).not.toBeInTheDocument()
    expect(screen.getByText('Example')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Snap a meal' }))
    expect(await screen.findByText('scanner page')).toBeInTheDocument()
    expect(api.writes('POST', 'meal')).toHaveLength(0)
  })
  it('Home card shows real totals and an empty prompt', async () => {
    signIn()
    mockApi({ meal: [mealRec('m1', today, { mealType: 'lunch', items: [dal(2)], source: 'database' })] })
    wrap(<NutritionCard />)
    expect(await screen.findByText('360')).toBeInTheDocument()
    expect(screen.queryByText(/Log your first meal/)).not.toBeInTheDocument()
    expect(screen.getByText('18g / 90g')).toBeInTheDocument()
  })

  it('Home card prompts to log the first meal', async () => {
    signIn()
    mockApi()
    wrap(<NutritionCard />)
    const link = await screen.findByRole('link', { name: 'Log your first meal' })
    expect(link).toHaveAttribute('href', '/nutrition/meal-diary')
  })
})
