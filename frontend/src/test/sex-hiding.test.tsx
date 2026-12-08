/** Cycle and PCOS features are hidden for male profiles everywhere and come back, with their data, for anyone else. */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { Suspense } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CycleRoute } from '../components/app/CycleRoute'
import { ConditionRoute } from '../components/app/ConditionRoute'
import { documentTitleFor } from '../components/app/RouteAnnouncer'
import { ToastProvider } from '../components/ui/Toast'
import { AuthProvider } from '../lib/auth'
import { chosenConditionIds } from '../lib/conditions'
import { addDays, toISO } from '../lib/dates'
import { headerFor, healthModulesFor, HUBS } from '../lib/nav'
import { REMINDER_TYPES } from '../lib/reminders/copy'
import { Health } from '../pages/Health'
import { Home } from '../pages/Home'
import { HubTiles } from '../pages/HubPage'
import { Onboarding } from '../pages/Onboarding'

const slugs = (p: { conditions?: string[]; sex?: string }) => healthModulesFor(p).map((m) => m.slug)
const lastPeriodStart = toISO(addDays(new Date(), -3))

function signIn(profile: Record<string, unknown>) {
  localStorage.setItem('bloomly.token', 't')
  localStorage.setItem('bloomly.user', JSON.stringify({ id: '1', email: 'e@b.co', name: 'Elena Rose', profile: { onboardingCompleted: true, ...profile } }))
}
const emptyApi = () =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify([]), { status: 200 })))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('condition and module helpers', () => {
  it('drops pcos from the chosen conditions for male only', () => {
    expect(chosenConditionIds({ conditions: ['PCOS', 'Thyroid'], sex: 'male' })).toEqual(['thyroid'])
    for (const sex of ['female', 'other', 'prefer_not', undefined]) {
      expect(chosenConditionIds({ conditions: ['PCOS', 'Thyroid'], sex })).toEqual(['pcos', 'thyroid'])
    }
  })

  it('leaves out the Period Tracker and PCOS Hub tiles for male, even with PCOS chosen', () => {
    const male = slugs({ conditions: ['PCOS', 'Fatty liver'], sex: 'male' })
    expect(male).not.toContain('period-tracker')
    expect(male).not.toContain('pcos-hub')
    expect(male).toContain('fatty-liver-hub')
    expect(male).toContain('mood')
  })

  it('restores both tiles when the sex is not male', () => {
    for (const sex of ['female', 'other', 'prefer_not', undefined]) {
      expect(slugs({ conditions: ['PCOS'], sex })).toEqual(['period-tracker', 'pcos-hub', ...HUBS.health.modules.slice(1).map((m) => m.slug)])
    }
  })

  it('gives the Period Tracker path the unknown-route title for male and its own title otherwise', () => {
    expect(headerFor('/health/period-tracker', [], false).title).toBe('Bloomly')
    expect(documentTitleFor('/health/period-tracker', [], false)).toBe(documentTitleFor('/health/not-a-page'))
    expect(headerFor('/health/period-tracker', [], true).title).toBe('Period Tracker')
    expect(headerFor('/health/period-tracker').title).toBe('Period Tracker')
  })

  it('has no period reminder type, so no period reminders are scheduled for anyone', () => {
    expect(REMINDER_TYPES.some((t) => /period|cycle/i.test(t))).toBe(false)
  })
})

describe('route guards', () => {
  const mount = (profile: Record<string, unknown>, ui: React.ReactNode) => {
    signIn(profile)
    render(
      <MemoryRouter>
        <AuthProvider>
          <Suspense fallback={null}>{ui}</Suspense>
        </AuthProvider>
      </MemoryRouter>,
    )
  }
  const notFound = () => screen.findByRole('heading', { name: 'We could not find that page' })

  it('shows NotFound for the Period Tracker route and the PCOS hub route for male', async () => {
    mount({ sex: 'male', conditions: ['PCOS'] }, <CycleRoute><h1>Period body</h1></CycleRoute>)
    expect(await notFound()).toBeInTheDocument()
    expect(screen.queryByText('Period body')).toBeNull()
    expect(document.body.textContent).not.toMatch(/period|cycle|PCOS/i)
    cleanup()
    mount({ sex: 'male', conditions: ['PCOS'] }, <ConditionRoute id="pcos"><h1>Hub body</h1></ConditionRoute>)
    expect(await notFound()).toBeInTheDocument()
    expect(screen.queryByText('Hub body')).toBeNull()
  })

  it.each(['female', 'other', 'prefer_not', undefined])('renders both pages for sex %s', async (sex) => {
    mount({ sex, conditions: ['PCOS'] }, <><CycleRoute><h1>Period body</h1></CycleRoute><ConditionRoute id="pcos"><h2>Hub body</h2></ConditionRoute></>)
    expect(await screen.findByRole('heading', { name: 'Period body' })).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Hub body' })).toBeInTheDocument()
  })
})

describe('Health hub tiles', () => {
  const tiles = (profile: Record<string, unknown>) => {
    signIn(profile)
    render(
      <MemoryRouter>
        <AuthProvider>
          <HubTiles tab="health" />
        </AuthProvider>
      </MemoryRouter>,
    )
    return within(screen.getByRole('region', { name: 'Modules' }))
  }

  it('male sees no Period Tracker or PCOS tile and a neutral description', () => {
    const r = tiles({ sex: 'male', conditions: ['PCOS', 'Thyroid'] })
    expect(r.queryByRole('link', { name: /Period Tracker/ })).toBeNull()
    expect(r.queryByRole('link', { name: /PCOS Hub/ })).toBeNull()
    expect(r.getByRole('link', { name: /Thyroid Hub/ })).toBeInTheDocument()
    expect(r.getByRole('link', { name: /Mood & Journal/ })).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/cycle/i)
  })

  it('female sees both tiles', () => {
    const r = tiles({ sex: 'female', conditions: ['PCOS'] })
    expect(r.getByRole('link', { name: /Period Tracker/ })).toBeInTheDocument()
    expect(r.getByRole('link', { name: /PCOS Hub/ })).toBeInTheDocument()
  })
})

describe('Home and Health pages', () => {
  const renderPage = (ui: React.ReactNode) =>
    render(
      <MemoryRouter>
        <AuthProvider>
          <ToastProvider>{ui}</ToastProvider>
        </AuthProvider>
      </MemoryRouter>,
    )

  it('Home: male has no cycle card, no cycle line in the hero and no Symptom quick action; female restores them with the stored data', async () => {
    emptyApi()
    signIn({ sex: 'male', lastPeriodStart, cycleLength: 28, periodLength: 5 })
    renderPage(<Home />)
    expect(await screen.findByRole('region', { name: 'Today at a glance' })).toBeInTheDocument()
    expect(screen.queryByText('Cycle sanctuary')).toBeNull()
    expect(screen.queryByText(/Add your last period/)).toBeNull()
    expect(screen.queryByText(/of your cycle/)).toBeNull()
    expect(screen.queryByText('Symptom')).toBeNull()
    cleanup()

    signIn({ sex: 'female', lastPeriodStart, cycleLength: 28, periodLength: 5 })
    renderPage(<Home />)
    expect(await screen.findByText('Cycle sanctuary')).toBeInTheDocument()
    expect(screen.getByText(/of your cycle/)).toBeInTheDocument()
    expect(screen.getByText('Symptom')).toBeInTheDocument()
  })

  it('Health: male sees only the module tiles; female sees the cycle dial and PCOS card with the stored data', async () => {
    emptyApi()
    signIn({ sex: 'male', lastPeriodStart, conditions: ['PCOS'] })
    renderPage(<Health />)
    expect(await screen.findByRole('region', { name: 'Modules' })).toBeInTheDocument()
    expect(screen.queryByText('Current cycle')).toBeNull()
    expect(screen.queryByLabelText('PCOS and hormonal harmony')).toBeNull()
    expect(screen.queryByText("Bunny's hormone tip")).toBeNull()
    expect(screen.queryByText(/Log today's symptoms/)).toBeNull()
    cleanup()

    signIn({ sex: 'female', lastPeriodStart, conditions: ['PCOS'] })
    renderPage(<Health />)
    expect(await screen.findByText('Current cycle')).toBeInTheDocument()
    expect(await screen.findByLabelText('PCOS and hormonal harmony')).toBeInTheDocument()
  })
})

describe('Onboarding summary and notifications', () => {
  const renderStep = (step: number, sex: string, extra: Record<string, unknown> = {}) => {
    emptyApi()
    signIn({ onboardingStep: step, sex, ...extra })
    render(
      <MemoryRouter initialEntries={[`/onboarding?step=${step}`]}>
        <AuthProvider>
          <Onboarding />
        </AuthProvider>
      </MemoryRouter>,
    )
  }

  it('summary has no Cycle row for male and has one otherwise', () => {
    renderStep(10, 'male', { lastPeriodStart })
    expect(screen.getByRole('heading', { name: 'All set!' })).toBeInTheDocument()
    expect(screen.queryByText('Cycle')).toBeNull()
    cleanup()
    renderStep(10, 'female', { lastPeriodStart })
    expect(screen.getByText('Cycle')).toBeInTheDocument()
  })

  it('a direct ?step=6 landing opens step 7 for male and step 6 otherwise', async () => {
    renderStep(6, 'male')
    expect(screen.getByRole('heading', { name: 'Your daily routine' })).toBeInTheDocument()
    cleanup()
    renderStep(6, 'other')
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Your menstrual cycle' })).toBeInTheDocument())
  })

  it('the Period and cycle reminder switch is not offered to male', () => {
    renderStep(8, 'male')
    expect(screen.queryByText('Period and cycle')).toBeNull()
    expect(screen.getByText('Water')).toBeInTheDocument()
    cleanup()
    renderStep(8, 'female')
    expect(screen.getByText('Period and cycle')).toBeInTheDocument()
  })

  it('step 1 does not promise cycle estimates to male', () => {
    renderStep(1, 'male')
    expect(screen.queryByText(/your cycle/i)).toBeNull()
    cleanup()
    renderStep(1, 'female')
    expect(screen.getByText('Understand your cycle with gentle estimates')).toBeInTheDocument()
  })
})
