/** Sex-aware gating helpers, onboarding step 4/5/6 behaviour and the Health profile Sex chips. */
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/ui/Toast'
import { AuthProvider } from '../lib/auth'
import { conditionChoices, draftFromProfile, goalChoices, nextStep, payloadForStep, prevStep, validateStep } from '../lib/onboarding'
import { parseProfile } from '../lib/profile'
import { cycleFeaturesEnabled, pcosAvailable, SEX_OPTIONS } from '../lib/sex'
import { HealthProfile } from '../pages/HealthProfile'
import { Onboarding } from '../pages/Onboarding'

function signIn(profile: Record<string, unknown>) {
  localStorage.setItem('bloomly.token', 't')
  localStorage.setItem('bloomly.user', JSON.stringify({ id: '1', email: 'e@b.co', name: 'Elena Rose', profile }))
}
const echoFetch = () =>
  vi.fn(async (_u: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body))
    return new Response(JSON.stringify({ id: '1', email: 'e@b.co', name: 'Elena Rose', profile: { ...body } }), { status: 200 })
  })
const bodies = (m: ReturnType<typeof echoFetch>) => m.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('sex helpers', () => {
  it('offers four options with stored values', () => {
    expect(SEX_OPTIONS.map((o) => [o.label, o.value])).toEqual([
      ['Female', 'female'],
      ['Male', 'male'],
      ['Other', 'other'],
      ['Prefer not to say', 'prefer_not'],
    ])
  })
  it('disables cycle and PCOS features only for male', () => {
    expect(cycleFeaturesEnabled({ sex: 'male' })).toBe(false)
    expect(pcosAvailable({ sex: 'male' })).toBe(false)
    for (const sex of ['female', 'other', 'prefer_not', undefined]) {
      expect(cycleFeaturesEnabled({ sex })).toBe(true)
      expect(pcosAvailable({ sex })).toBe(true)
    }
    expect(cycleFeaturesEnabled(null)).toBe(true)
  })
  it('parses sex defensively', () => {
    expect(parseProfile({ sex: 'male' }).sex).toBe('male')
    expect(parseProfile({ sex: 'robot' }).sex).toBeUndefined()
    expect(parseProfile({ sex: 3 }).sex).toBeUndefined()
  })
})

describe('onboarding rules', () => {
  it('skips step 6 in both directions only for male', () => {
    expect(nextStep(5, 'male')).toBe(7)
    expect(prevStep(7, 'male')).toBe(5)
    for (const sex of ['female', 'other', 'prefer_not', undefined]) {
      expect(nextStep(5, sex)).toBe(6)
      expect(prevStep(7, sex)).toBe(6)
    }
    expect(nextStep(4, 'male')).toBe(5)
  })
  it('drops PCOS from chips and draft for male, keeps it otherwise', () => {
    expect(conditionChoices('male')).not.toContain('PCOS')
    for (const sex of ['female', 'other', 'prefer_not', undefined]) expect(conditionChoices(sex)).toContain('PCOS')
    expect(draftFromProfile(parseProfile({ sex: 'male', conditions: ['PCOS', 'Thyroid'] })).conditions).toEqual(['Thyroid'])
    expect(draftFromProfile(parseProfile({ sex: 'female', conditions: ['PCOS'] })).conditions).toEqual(['PCOS'])
    const male = draftFromProfile(parseProfile({ sex: 'male' }))
    expect(payloadForStep(5, { ...male, consent: true, conditions: ['PCOS', 'Thyroid'] }).conditions).toEqual(['Thyroid'])
  })
  it('saves sex with the goals in the step 3 payload, clears it with null, and keeps it out of step 4', () => {
    const d = { ...draftFromProfile(parseProfile({})), goals: ['Hydration'] }
    expect(payloadForStep(3, { ...d, sex: 'other' })).toEqual({ goals: ['Hydration'], sex: 'other' })
    expect(payloadForStep(3, d)).toEqual({ goals: ['Hydration'], sex: null })
    expect('sex' in payloadForStep(4, { ...d, sex: 'other' })).toBe(false)
  })
  it('offers the cycle and PCOS goals unless male, and never sends them for male', () => {
    expect(goalChoices('male')).not.toContain('Cycle health')
    expect(goalChoices('male')).not.toContain('PCOS care')
    expect(goalChoices('male')).toContain('Hydration')
    for (const sex of ['female', 'other', 'prefer_not', undefined]) {
      expect(goalChoices(sex)).toContain('Cycle health')
      expect(goalChoices(sex)).toContain('PCOS care')
    }
    const d = { ...draftFromProfile(parseProfile({})), sex: 'male' as const, goals: ['Cycle health', 'PCOS care', 'Hydration'] }
    expect(payloadForStep(3, d).goals).toEqual(['Hydration'])
    expect(draftFromProfile(parseProfile({ sex: 'male', goals: ['Cycle health', 'Hydration'] })).goals).toEqual(['Hydration'])
    expect(validateStep(3, { ...d, goals: ['Cycle health'] }).goals).toBeDefined()
  })
})

function renderOnboarding() {
  render(
    <MemoryRouter initialEntries={['/onboarding']}>
      <AuthProvider>
        <Onboarding />
      </AuthProvider>
    </MemoryRouter>,
  )
}

describe('Onboarding page', () => {
  it('male: Sex is on the goals step, no cycle or PCOS goal chips, step 5 has no PCOS chip, Continue goes 5 to 7 and Back returns to 5', async () => {
    signIn({ onboardingStep: 3, goals: ['Cycle health', 'Hydration'] })
    const f = echoFetch()
    vi.stubGlobal('fetch', f)
    const u = userEvent.setup()
    renderOnboarding()
    const group = screen.getByRole('radiogroup', { name: /Sex/ })
    expect(group).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cycle health' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'PCOS care' })).toBeInTheDocument()
    await u.click(screen.getByRole('radio', { name: 'Male' }))
    expect(screen.getByRole('radio', { name: 'Male' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('radio', { name: 'Female' })).toHaveAttribute('aria-checked', 'false')
    expect(screen.queryByRole('button', { name: 'Cycle health' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'PCOS care' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Hydration' })).toHaveAttribute('aria-pressed', 'true')
    await u.click(screen.getByRole('button', { name: 'Continue' }))
    expect(await screen.findByRole('heading', { name: 'About you' })).toBeInTheDocument()
    expect(bodies(f)[0]).toEqual({ goals: ['Hydration'], sex: 'male', onboardingStep: 4 })
    await u.click(screen.getByRole('button', { name: 'Continue' }))
    expect(await screen.findByRole('heading', { name: 'Health information' })).toBeInTheDocument()
    expect('sex' in bodies(f)[1]).toBe(false)
    expect(screen.queryByRole('button', { name: 'PCOS' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Thyroid' })).toBeInTheDocument()
    await u.click(screen.getByRole('button', { name: 'Continue' }))
    expect(await screen.findByRole('heading', { name: 'Your daily routine' })).toBeInTheDocument()
    expect(bodies(f)[2]).toMatchObject({ onboardingStep: 7 })
    expect(bodies(f).some((b) => 'cycleLength' in b)).toBe(false)
    await u.click(screen.getByRole('button', { name: 'Back' }))
    expect(await screen.findByRole('heading', { name: 'Health information' })).toBeInTheDocument()
  })

  it('male: Skip on step 5 also jumps to step 7', async () => {
    signIn({ onboardingStep: 5, sex: 'male' })
    vi.stubGlobal('fetch', echoFetch())
    const u = userEvent.setup()
    renderOnboarding()
    await u.click(screen.getByRole('button', { name: 'Skip' }))
    expect(await screen.findByRole('heading', { name: 'Your daily routine' })).toBeInTheDocument()
  })

  it.each(['female', 'other', 'prefer_not'])('%s: PCOS chip offered and step 6 is shown', async (sex) => {
    signIn({ onboardingStep: 5, sex })
    vi.stubGlobal('fetch', echoFetch())
    const u = userEvent.setup()
    renderOnboarding()
    expect(screen.getByRole('button', { name: 'PCOS' })).toBeInTheDocument()
    await u.click(screen.getByRole('button', { name: 'Continue' }))
    expect(await screen.findByRole('heading', { name: 'Your menstrual cycle' })).toBeInTheDocument()
  })

  it('choosing male removes a selected PCOS chip from the draft', async () => {
    signIn({ onboardingStep: 3, goals: ['Hydration'], sex: 'female', consent: { healthData: true, at: '2024-01-01T00:00:00Z' }, conditions: ['PCOS'] })
    const f = echoFetch()
    vi.stubGlobal('fetch', f)
    const u = userEvent.setup()
    renderOnboarding()
    await u.click(screen.getByRole('radio', { name: 'Male' }))
    await u.click(screen.getByRole('button', { name: 'Continue' }))
    await u.click(await screen.findByRole('button', { name: 'Continue' }))
    await screen.findByRole('heading', { name: 'Health information' })
    expect(screen.queryByRole('button', { name: 'PCOS' })).toBeNull()
    await u.click(screen.getByRole('button', { name: 'Continue' }))
    await waitFor(() => expect(f).toHaveBeenCalledTimes(3))
    expect(bodies(f)[2].conditions).toEqual([])
  })
})

describe('Health profile', () => {
  const renderPage = () =>
    render(
      <AuthProvider>
        <ToastProvider>
          <HealthProfile />
        </ToastProvider>
      </AuthProvider>,
    )
  const consent = { healthData: true, at: '2024-01-01T00:00:00Z' }

  it('saves the Sex choice with patchProfile and hides PCOS for male', async () => {
    signIn({ onboardingCompleted: true, consent, conditions: ['PCOS', 'Thyroid'] })
    const f = echoFetch()
    vi.stubGlobal('fetch', f)
    const u = userEvent.setup()
    renderPage()
    expect(screen.getByRole('button', { name: 'PCOS' })).toHaveAttribute('aria-pressed', 'true')
    await u.click(screen.getByRole('radio', { name: 'Male' }))
    await waitFor(() => expect(f).toHaveBeenCalledTimes(1))
    expect(bodies(f)[0]).toEqual({ sex: 'male' })
    expect(screen.queryByRole('button', { name: 'PCOS' })).toBeNull()
    await u.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(f).toHaveBeenCalledTimes(2))
    expect(bodies(f)[1].conditions).toEqual(['Thyroid'])
  })

  it('switching to male also removes the cycle and PCOS goals from saved goals', async () => {
    signIn({ onboardingCompleted: true, consent, goals: ['Cycle health', 'PCOS care', 'Hydration'] })
    const f = echoFetch()
    vi.stubGlobal('fetch', f)
    renderPage()
    await userEvent.setup().click(screen.getByRole('radio', { name: 'Male' }))
    await waitFor(() => expect(f).toHaveBeenCalledTimes(1))
    expect(bodies(f)[0]).toEqual({ sex: 'male', goals: ['Hydration'] })
  })

  it.each(['female', 'other', 'prefer_not'])('%s keeps the PCOS chip', (sex) => {
    signIn({ onboardingCompleted: true, consent, sex })
    vi.stubGlobal('fetch', echoFetch())
    renderPage()
    expect(screen.getByRole('button', { name: 'PCOS' })).toBeInTheDocument()
    expect(screen.getByRole('radiogroup', { name: /Sex/ })).toBeInTheDocument()
  })
})
