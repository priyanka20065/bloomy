import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { vi } from 'vitest'
import { CycleCard } from '../components/home/HomeSections'
import { ToastProvider } from '../components/ui/Toast'
import { AuthProvider, ProtectedRoute } from '../lib/auth'
import { cycleInfo } from '../lib/cycle'
import { addDays, toISO } from '../lib/dates'
import { useCycle } from '../lib/hooks/useCycle'
import { draftFromProfile, payloadForStep, startStep, validateStep } from '../lib/onboarding'
import { initials, parseProfile } from '../lib/profile'
import { Onboarding } from '../pages/Onboarding'
import { splashDestination } from '../pages/Splash'

function signIn(profile: Record<string, unknown> | null) {
  localStorage.setItem('bloomly.token', 't')
  localStorage.setItem('bloomly.user', JSON.stringify({ id: '1', email: 'e@b.co', name: 'Elena Rose', profile }))
}

afterEach(() => vi.unstubAllGlobals())

describe('parseProfile', () => {
  it('tolerates bad types and non-objects', () => {
    expect(parseProfile(null).goals).toEqual([])
    expect(parseProfile('x').onboardingCompleted).toBeUndefined()
    const p = parseProfile({
      goals: 'nope',
      age: '30',
      cycleLength: 28,
      lastPeriodStart: 'yesterday',
      activityLevel: 'extreme',
      notifications: 5,
      consent: { healthData: 'yes' },
      medicines: ['Iron', 3, ''],
      onboardingCompleted: 'true',
    })
    expect(p).toMatchObject({ goals: [], age: undefined, cycleLength: 28, lastPeriodStart: undefined, activityLevel: undefined, notifications: undefined, consent: undefined, medicines: ['Iron'], onboardingCompleted: undefined })
  })
  it('keeps valid values', () => {
    const p = parseProfile({ goals: ['Hydration'], activityLevel: 'light', wakeTime: '07:30', bedTime: '25:00', lastPeriodStart: '2025-01-05' })
    expect(p).toMatchObject({ goals: ['Hydration'], activityLevel: 'light', wakeTime: '07:30', bedTime: undefined, lastPeriodStart: '2025-01-05' })
    expect(initials('elena rose')).toBe('ER')
    expect(initials('')).toBe('?')
  })
  it('parses structured medicine mode only from booleans and keeps legacy arrays', () => {
    const legacy = { medicines: ['Iron'], conditions: ['PCOS'], allergies: ['Pollen'] }
    expect(parseProfile({ ...legacy, structuredMedicines: true })).toMatchObject({ ...legacy, structuredMedicines: true })
    expect(parseProfile({ ...legacy, structuredMedicines: false })).toMatchObject({ ...legacy, structuredMedicines: false })
    expect(parseProfile(legacy).structuredMedicines).toBeUndefined()

    for (const value of ['true', 1, null, [], {}]) {
      const parsed = parseProfile({ ...legacy, structuredMedicines: value })
      expect(parsed.structuredMedicines).toBeUndefined()
      expect(parsed).toMatchObject(legacy)
    }
  })
  it('reads bunny keys and drops wrong types', () => {
    const ok = parseProfile({
      bunnyBow: 'polka dot bow', bunnyHat: 'party hat', bunnyUnlocked: ['hat:party hat', 7, ''],
      bunnyActiveDays: 0, bunnyWaterGoalDays: 100000, bunnyMealsLogged: 7, bunnyPeriodDaysLogged: 2,
      bunnyLastActiveDay: '2025-06-12', bunnyCountedThrough: '2025-06-11',
    })
    expect(ok).toMatchObject({
      bunnyBow: 'polka dot bow', bunnyHat: 'party hat', bunnyUnlocked: ['hat:party hat'],
      bunnyActiveDays: 0, bunnyWaterGoalDays: 100000, bunnyMealsLogged: 7, bunnyPeriodDaysLogged: 2,
      bunnyLastActiveDay: '2025-06-12', bunnyCountedThrough: '2025-06-11',
    })
    const bad = parseProfile({
      bunnyBow: 3, bunnyHat: '  ', bunnyUnlocked: 'hat:party hat',
      bunnyActiveDays: -1, bunnyWaterGoalDays: 100001, bunnyMealsLogged: 2.5, bunnyPeriodDaysLogged: '3',
      bunnyLastActiveDay: 'yesterday', bunnyCountedThrough: 20250611,
    })
    for (const k of ['bunnyBow', 'bunnyHat', 'bunnyUnlocked', 'bunnyActiveDays', 'bunnyWaterGoalDays', 'bunnyMealsLogged', 'bunnyPeriodDaysLogged', 'bunnyLastActiveDay', 'bunnyCountedThrough'] as const) {
      expect(bad[k]).toBeUndefined()
    }
  })
})

describe('onboarding validation', () => {
  const base = draftFromProfile(parseProfile({}))
  it('checks cycle length, period length and future dates', () => {
    expect(validateStep(6, { ...base, cycleLength: 70 }).cycleLength).toMatch(/15 and 60/)
    expect(validateStep(6, { ...base, periodLength: 0 }).periodLength).toMatch(/1 and 15/)
    expect(validateStep(6, { ...base, lastPeriodStart: '2999-01-01' }).lastPeriodStart).toMatch(/future/)
    expect(validateStep(6, { ...base, lastPeriodStart: '2025-02-10', lastPeriodEnd: '2025-02-01' }, '2025-03-01').lastPeriodEnd).toMatch(/after the start/)
    expect(validateStep(6, { ...base, lastPeriodStart: '2025-02-01' }, '2025-03-01')).toEqual({})
    expect(validateStep(6, { ...base, cycleUnsure: true, cycleLength: 99 })).toEqual({})
  })
  it('checks time format, water goal, goals and body numbers', () => {
    expect(validateStep(7, { ...base, wakeTime: '7am' }).wakeTime).toBeDefined()
    expect(validateStep(7, { ...base, waterGoalMl: 100 }).waterGoalMl).toBeDefined()
    expect(validateStep(7, base)).toEqual({})
    expect(validateStep(3, base).goals).toBeDefined()
    expect(validateStep(4, { ...base, age: '5' }).age).toBeDefined()
    expect(validateStep(4, { ...base, age: '30.5' }).age).toBeDefined()
    expect(validateStep(4, { ...base, age: '', heightCm: '170', weightKg: '60' })).toEqual({})
  })
  it('saves nothing sensitive without consent', () => {
    const p = payloadForStep(5, { ...base, consent: false, conditions: ['PCOS'], medicines: ['Iron'] })
    expect(p).toMatchObject({ consent: { healthData: false }, conditions: null, allergies: null, medicines: null })
  })
  it('resumes at ?step, else the saved step, clamped', () => {
    expect(startStep('6', 2)).toBe(6)
    expect(startStep(null, 4)).toBe(4)
    expect(startStep(null, undefined)).toBe(1)
    expect(startStep('99', 2)).toBe(10)
    expect(startStep('abc', 3)).toBe(3)
  })
})

describe('Onboarding page', () => {
  it('resumes at the saved step and Continue PATCHes with onboardingStep', async () => {
    signIn({ onboardingStep: 3, bunnyName: 'Bloom' })
    const fetchMock = vi.fn(async (_u: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body))
      return new Response(JSON.stringify({ id: '1', email: 'e@b.co', name: 'Elena Rose', profile: { onboardingStep: 4, ...body } }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
    render(
      <MemoryRouter initialEntries={['/onboarding']}>
        <AuthProvider>
          <Onboarding />
        </AuthProvider>
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: 'Your wellness goals' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(await screen.findByText(/at least one goal/)).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Hydration' }))
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/me/profile')
    expect(init?.method).toBe('PATCH')
    expect(JSON.parse(String(init?.body))).toEqual({ goals: ['Hydration'], sex: null, onboardingStep: 4 })
    expect(await screen.findByRole('heading', { name: 'About you' })).toBeInTheDocument()
  })

  it('shows the server error softly and stays on the step', async () => {
    signIn({ onboardingStep: 2 })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'age must be between 10 and 120' }), { status: 400 })))
    render(
      <MemoryRouter>
        <AuthProvider>
          <Onboarding />
        </AuthProvider>
      </MemoryRouter>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(await screen.findByText('age must be between 10 and 120')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Meet your bunny companion' })).toBeInTheDocument()
  })
})

describe('guard', () => {
  const tree = (
    <MemoryRouter initialEntries={['/secret']}>
      <AuthProvider>
        <Routes>
          <Route path="/onboarding" element={<p>onboarding page</p>} />
          <Route path="/secret" element={<ProtectedRoute><p>secret</p></ProtectedRoute>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>
  )
  it('redirects to /onboarding until onboardingCompleted', () => {
    signIn({ onboardingCompleted: false })
    render(tree)
    expect(screen.getByText('onboarding page')).toBeInTheDocument()
  })
  it('lets completed users through', () => {
    signIn({ onboardingCompleted: true })
    render(tree)
    expect(screen.getByText('secret')).toBeInTheDocument()
  })
  it('routes after the splash', () => {
    expect(splashDestination(null, null, '/health')).toBe('/login')
    expect(splashDestination('t', {}, '/health')).toBe('/onboarding')
    expect(splashDestination('t', { onboardingCompleted: true }, '/health')).toBe('/health')
    expect(splashDestination('t', { onboardingCompleted: true }, undefined)).toBe('/')
  })
})

describe('cycle on Home', () => {
  function Probe() {
    const { info, hasData } = useCycle()
    return <CycleCard cycle={hasData ? info : null} />
  }
  const wrap = (ui: ReactNode) =>
    render(
      <MemoryRouter>
        <AuthProvider>
          <ToastProvider>{ui}</ToastProvider>
        </AuthProvider>
      </MemoryRouter>,
    )
  it('asks for the last period when missing', () => {
    signIn({ onboardingCompleted: true })
    wrap(<Probe />)
    expect(screen.getByText('Add your last period to see your cycle estimate')).toBeInTheDocument()
  })
  it('computes the day from the profile', () => {
    const start = toISO(addDays(new Date(), -9))
    signIn({ onboardingCompleted: true, lastPeriodStart: start, cycleLength: 30, periodLength: 4 })
    wrap(<Probe />)
    const day = cycleInfo({ lastPeriodStart: start, cycleLength: 30, periodLength: 4 }).day
    expect(day).toBe(10)
    expect(screen.getByText(new RegExp(`Day ${day} •`))).toBeInTheDocument()
    expect(screen.queryByText(/Add your last period/)).not.toBeInTheDocument()
  })
})
