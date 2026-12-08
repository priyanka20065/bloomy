/** Health profile page: choose, remove, None exclusivity, keyboard, failure keeps selection, consent, route and menu item. */
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { ToastProvider } from '../components/ui/Toast'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { useChosenConditions } from '../lib/hooks/useChosenConditions'
import { HealthProfile, HEALTH_PROFILE_COPY } from '../pages/HealthProfile'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const urlOf = (input: RequestInfo | URL) => (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)

let profile: Record<string, unknown>
let patchStatus = 200
const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = urlOf(input)
  if (url.startsWith('/api/me/profile') && init?.method === 'PATCH') {
    if (patchStatus !== 200) return json({ error: 'boom' }, patchStatus)
    profile = { ...profile, ...JSON.parse(String(init.body)) }
    return json(makeUser())
  }
  return url.startsWith('/api/me') ? json(makeUser()) : json([])
})
const makeUser = (): User => ({ id: 'u1', email: 'a@b.c', name: 'Ana', profile })
const patches = () => fetchSpy.mock.calls.filter(([i, init]) => urlOf(i).startsWith('/api/me/profile') && init?.method === 'PATCH')
const lastPatch = () => JSON.parse(String(patches().at(-1)?.[1]?.body))

function Chosen() {
  return <p data-testid="chosen">{useChosenConditions().join(',')}</p>
}

function renderPage() {
  localStorage.setItem(TOKEN_KEY, 'test-token')
  localStorage.setItem(USER_KEY, JSON.stringify(makeUser()))
  return render(
    <AuthProvider>
      <ToastProvider>
        <Chosen />
        <HealthProfile />
      </ToastProvider>
    </AuthProvider>,
  )
}

const chip = (name: string) => screen.getByRole('button', { name })

beforeEach(() => {
  profile = { onboardingCompleted: true, consent: { healthData: true, at: '2024-01-01T00:00:00Z' }, conditions: ['PCOS'] }
  patchStatus = 200
  vi.stubGlobal('fetch', fetchSpy)
})
afterEach(() => {
  vi.unstubAllGlobals()
  fetchSpy.mockClear()
  localStorage.clear()
})

describe('HealthProfile page', () => {
  it('lists the conditions alphabetically with None and Other, and preselects saved ones', () => {
    renderPage()
    const names = Array.from(chip('Anaemia').parentElement!.querySelectorAll('button')).map((b) => b.textContent)
    expect(names).toEqual(['Anaemia', 'Diabetes', 'Fatty liver', 'High blood pressure', 'Migraine', 'PCOS', 'Thyroid', 'None', 'Other'])
    expect(chip('PCOS')).toHaveAttribute('aria-pressed', 'true')
    expect(chip('Thyroid')).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByText(HEALTH_PROFILE_COPY.keepNote)).toBeInTheDocument()
  })

  it('chooses and removes conditions; the chosen hubs update at once without a reload', async () => {
    const u = userEvent.setup()
    renderPage()
    expect(screen.getByTestId('chosen')).toHaveTextContent('pcos')
    await u.click(chip('Thyroid'))
    await u.click(chip('PCOS'))
    await u.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText(HEALTH_PROFILE_COPY.saved)).toHaveAttribute('role', 'status')
    expect(lastPatch().conditions).toEqual(['Thyroid'])
    expect(lastPatch().consent.healthData).toBe(true)
    expect(screen.getByTestId('chosen')).toHaveTextContent(/^thyroid$/)
  })

  it('None is exclusive and choosing a condition clears it', async () => {
    const u = userEvent.setup()
    renderPage()
    await u.click(chip('None'))
    expect(chip('None')).toHaveAttribute('aria-pressed', 'true')
    expect(chip('PCOS')).toHaveAttribute('aria-pressed', 'false')
    await u.click(chip('Migraine'))
    expect(chip('None')).toHaveAttribute('aria-pressed', 'false')
    await u.click(chip('None'))
    await u.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText(HEALTH_PROFILE_COPY.saved)
    expect(lastPatch().conditions).toEqual(['None'])
    expect(screen.getByTestId('chosen')).toHaveTextContent(/^$/)
  })

  it('saves Other text capped at 60 characters', async () => {
    const u = userEvent.setup()
    renderPage()
    await u.click(chip('Other'))
    const box = screen.getByLabelText(HEALTH_PROFILE_COPY.other)
    expect(box).toHaveAttribute('maxlength', '60')
    await u.type(box, '  Asthma ')
    await u.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText(HEALTH_PROFILE_COPY.saved)
    expect(lastPatch().conditions).toEqual(['PCOS', 'Asthma'])
  })

  it('works from the keyboard', async () => {
    const u = userEvent.setup()
    renderPage()
    await u.keyboard('{Tab>4/}') // four Sex chips
    await u.tab() // consent switch
    expect(screen.getByRole('switch')).toHaveFocus()
    await u.tab()
    expect(chip('Anaemia')).toHaveFocus()
    await u.keyboard('{Enter}')
    expect(chip('Anaemia')).toHaveAttribute('aria-pressed', 'true')
    await u.keyboard('{Tab>9/}')
    const save = screen.getByRole('button', { name: 'Save' })
    expect(save).toHaveFocus()
    expect(save.className).toContain('min-h-11')
    await u.keyboard(' ')
    expect(await screen.findByText(HEALTH_PROFILE_COPY.saved)).toBeInTheDocument()
    expect(lastPatch().conditions).toEqual(['PCOS', 'Anaemia'])
  })

  it('keeps the selection and shows an error when saving fails', async () => {
    patchStatus = 500
    const u = userEvent.setup()
    renderPage()
    await u.click(chip('Diabetes'))
    await u.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText(HEALTH_PROFILE_COPY.failure)).toBeInTheDocument()
    expect(chip('Diabetes')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('chosen')).toHaveTextContent(/^pcos$/)
    expect(screen.queryByText(HEALTH_PROFILE_COPY.saved)).not.toBeInTheDocument()
  })

  it('when health data consent was declined, chips and Save are disabled until consent is given', async () => {
    profile = { onboardingCompleted: true, consent: { healthData: false, at: '2024-01-01T00:00:00Z' } }
    const u = userEvent.setup()
    renderPage()
    expect(screen.getByText(HEALTH_PROFILE_COPY.consentNote)).toBeInTheDocument()
    expect(chip('Thyroid')).toBeDisabled()
    expect(chip('Save')).toBeDisabled()
    await u.click(screen.getByRole('switch'))
    await u.click(chip('Thyroid'))
    await u.click(chip('Save'))
    await screen.findByText(HEALTH_PROFILE_COPY.saved)
    expect(lastPatch().consent.healthData).toBe(true)
    expect(lastPatch().conditions).toEqual(['Thyroid'])
  })
})

describe('Health profile route and menu item', () => {
  function renderAt(route: string) {
    localStorage.setItem(TOKEN_KEY, 'test-token')
    localStorage.setItem(USER_KEY, JSON.stringify(makeUser()))
    render(
      <MemoryRouter initialEntries={[{ pathname: '/splash', state: { from: route } }]}>
        <AuthProvider>
          <ToastProvider>
            <BunnyBusProvider bus={createReactionBus()}>
              <App />
            </BunnyBusProvider>
          </ToastProvider>
        </AuthProvider>
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }))
  }

  it('renders /settings/health-profile with its title and Go back to Home', async () => {
    renderAt('/settings/health-profile')
    expect(await screen.findByRole('heading', { level: 1, name: 'Health profile' }, { timeout: 10_000 })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Health profile' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }))
    // Full-App lazy route under a loaded full suite: allow extra time (assertion unchanged).
    expect(await screen.findByRole('heading', { level: 1, name: 'Home' }, { timeout: 20_000 })).toBeInTheDocument()
  }, 30_000)

  it('the avatar menu has Health profile after Reminders and opens the page', async () => {
    renderAt('/health')
    expect(await screen.findByRole('heading', { level: 1, name: 'Health' }, { timeout: 10_000 })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Account menu' }))
    const items = screen.getAllByRole('menuitem').map((i) => i.textContent?.replace(/^[a-z_]+(?=[A-Z])/, ''))
    expect(items.indexOf('Health profile')).toBe(items.indexOf('Reminders') + 1)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Health profile' }))
    expect(await screen.findByRole('heading', { level: 2, name: 'Health profile' }, { timeout: 10_000 })).toBeInTheDocument()
  }, 20_000)
})
