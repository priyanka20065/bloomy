import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { vi, type Mock } from 'vitest'
import { MindfulChecklist } from '../components/home/HomeSections'
import { ToastProvider } from '../components/ui/Toast'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus, DEFAULT_REACTION_MS, type ReactionBus } from '../lib/bunny/reactionBus'
import { Buddy } from '../pages/Buddy'
import { Home } from '../pages/Home'
import { Onboarding } from '../pages/Onboarding'

interface Call {
  method: string
  url: string
  body: { data?: unknown; clientId?: string; date?: string } | null
}

/** In-memory fake of /api/records: GET lists `seed[type]`, POST and PUT echo the body with an id. */
function mockApi(seed: Record<string, unknown[]> = {}) {
  const calls: Call[] = []
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : null
    calls.push({ method, url, body })
    const m = /\/api\/records\/([a-z_]+)(?:\/([^?]+))?/.exec(url)
    const type = m?.[1] ?? ''
    if (method === 'GET') return new Response(JSON.stringify(seed[type] ?? []), { status: 200 })
    const id = m?.[2] ?? `${type}-1`
    return new Response(
      JSON.stringify({ id, type, clientId: body?.clientId ?? null, date: body?.date ?? null, data: body?.data, createdAt: '', updatedAt: '' }),
      { status: 200 },
    )
  })
  vi.stubGlobal('fetch', fn)
  return calls
}

function signIn(profile: Record<string, unknown> | null = null) {
  localStorage.setItem('bloomly.token', 't')
  localStorage.setItem('bloomly.user', JSON.stringify({ id: '1', email: 'e@b.co', name: 'Elena Rose', profile }))
}

/** A real bus whose `react` and `hold` are spied on, so reactions still run on their normal schedule. */
function spyBus() {
  const bus = createReactionBus()
  const realHold = bus.hold
  const releases: Mock<() => void>[] = []
  const react = vi.spyOn(bus, 'react')
  const hold = vi.spyOn(bus, 'hold').mockImplementation((state, opts) => {
    const release = vi.fn(realHold(state, opts))
    releases.push(release)
    return release
  })
  return { bus, react, hold, releases }
}

const wrap = (bus: ReactionBus, ui: ReactNode) =>
  render(
    <MemoryRouter>
      <AuthProvider>
        <ToastProvider>
          <BunnyBusProvider bus={bus}>{ui}</BunnyBusProvider>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  )

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('reaction wiring', () => {
  it('+250ml triggers Drinking (7.1)', async () => {
    signIn()
    const calls = mockApi()
    const { bus, react } = spyBus()
    wrap(bus, <Home />)
    await waitFor(() => expect(screen.getByTestId('water-total')).toHaveTextContent('0'))
    await userEvent.click(screen.getByRole('button', { name: '250ml' }))
    expect(react).toHaveBeenCalledWith('drinking', expect.anything())
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/api/records/water'))).toBe(true))
    act(() => bus.reset())
  })

  it('celebrates for 3000 ms only when the last unchecked checklist item is checked (7.3)', async () => {
    signIn()
    const calls = mockApi({
      checklist: [{ id: 'c1', type: 'checklist', clientId: null, date: null, data: { items: { walk: true } }, createdAt: '', updatedAt: '' }],
    })
    const { bus, react } = spyBus()
    wrap(bus, <MindfulChecklist />)
    await waitFor(() => expect(screen.getByLabelText(/Morning walk/)).toBeChecked())

    // A non-final item: one item is still unchecked afterwards.
    await userEvent.click(screen.getByLabelText(/Hydrate through the day/))
    await waitFor(() => expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(1))
    expect(react).not.toHaveBeenCalledWith('celebrating', expect.anything())

    // The final item.
    await userEvent.click(screen.getByLabelText(/gratitude/))
    expect(react).toHaveBeenCalledTimes(1)
    expect(react).toHaveBeenCalledWith('celebrating', expect.objectContaining({ durationMs: 3000 }))
    await waitFor(() => expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(2))
    act(() => bus.reset())
  })

  it('Buddy mic on holds Thinking; mic off releases it and triggers Talking (7.4, 7.5)', async () => {
    signIn({ onboardingCompleted: true })
    mockApi()
    const { bus, react, hold, releases } = spyBus()
    wrap(bus, <Buddy />)
    const mic = screen.getByRole('button', { name: 'Activate voice memory' })

    await userEvent.click(mic)
    expect(hold).toHaveBeenCalledTimes(1)
    expect(hold).toHaveBeenCalledWith('thinking', expect.anything())
    expect(bus.getSnapshot()).toMatchObject({ state: 'thinking', source: 'held' })
    expect(releases[0]).not.toHaveBeenCalled()
    expect(react).not.toHaveBeenCalledWith('talking', expect.anything())

    await userEvent.click(mic)
    expect(releases[0]).toHaveBeenCalledTimes(1)
    expect(react).toHaveBeenCalledWith('talking', expect.anything())
    expect(bus.getSnapshot()).toMatchObject({ state: 'talking', source: 'timed' })
    expect(hold).toHaveBeenCalledTimes(1)
    act(() => bus.reset())
  })

  it('a failed water save keeps the error toast and the reaction expires on schedule (7.8)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
    signIn()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_u: string, init?: RequestInit) =>
        init?.method === 'POST' ? new Response(JSON.stringify({ error: 'nope' }), { status: 500 }) : new Response('[]', { status: 200 }),
      ),
    )
    const { bus, react } = spyBus()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    wrap(bus, <Home />)
    await waitFor(() => expect(screen.getByTestId('water-total')).toHaveTextContent('0'))
    await user.click(screen.getByRole('button', { name: '250ml' }))
    expect(react).toHaveBeenCalledWith('drinking', expect.anything())

    expect(await screen.findByText('nope')).toBeInTheDocument()
    expect(screen.getByTestId('water-total')).toHaveTextContent('0')
    // The failure does not cancel the reaction; it ends on its normal timer.
    expect(bus.getSnapshot()).toMatchObject({ state: 'drinking', source: 'timed' })
    act(() => {
      vi.advanceTimersByTime(DEFAULT_REACTION_MS)
    })
    expect(bus.getSnapshot()).toMatchObject({ state: 'happy', source: 'ambient', reactionId: 0 })
    expect(react).toHaveBeenCalledTimes(1)
  })
})

describe('onboarding step 9 (14.1)', () => {
  it('offers the same three option groups and saves the same keys', async () => {
    signIn({ onboardingStep: 9 })
    const fetchMock = vi.fn(async (_u: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body))
      return new Response(JSON.stringify({ id: '1', email: 'e@b.co', name: 'Elena Rose', profile: { onboardingStep: 9, ...body } }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
    const bus = createReactionBus()
    render(
      <MemoryRouter initialEntries={['/onboarding']}>
        <AuthProvider>
          <BunnyBusProvider bus={bus}>
            <Onboarding />
          </BunnyBusProvider>
        </AuthProvider>
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: 'Customize your bunny' })).toBeInTheDocument()
    expect(screen.getByTestId('bunny-preview')).toBeInTheDocument()

    const groups = screen.getAllByRole('radiogroup')
    expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual(['Outfit', 'Accessory', 'Background'])
    const names = (label: string) => within(screen.getByRole('radiogroup', { name: label })).getAllByRole('radio').map((r) => r.textContent)
    expect(names('Outfit')).toEqual(['None', 'Bow', 'Flower crown', 'Hoodie'])
    expect(names('Accessory')).toEqual(['None', 'Glasses', 'Scarf', 'Heart badge'])
    expect(names('Background')).toEqual(['Garden', 'Clouds', 'Night sky', 'Blossom'])

    await userEvent.click(within(screen.getByRole('radiogroup', { name: 'Outfit' })).getByRole('radio', { name: 'Hoodie' }))
    await userEvent.click(within(screen.getByRole('radiogroup', { name: 'Accessory' })).getByRole('radio', { name: 'Scarf' }))
    await userEvent.click(within(screen.getByRole('radiogroup', { name: 'Background' })).getByRole('radio', { name: 'Night sky' }))
    expect(within(screen.getByRole('radiogroup', { name: 'Outfit' })).getByRole('radio', { name: 'Hoodie' })).toHaveAttribute('aria-checked', 'true')

    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/me/profile')
    expect(init?.method).toBe('PATCH')
    expect(JSON.parse(String(init?.body))).toEqual({
      bunnyOutfit: 'hoodie',
      bunnyAccessory: 'scarf',
      bunnyBackground: 'night sky',
      onboardingStep: 10,
    })
    expect(await screen.findByRole('heading', { name: 'All set!' })).toBeInTheDocument()
  })
})
