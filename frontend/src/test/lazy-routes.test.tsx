/** Lazy routes and route isolation (Requirements 20.1, 20.2, 21.2, 21.5). */
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { lazy, Suspense, type ReactElement } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppErrorBoundary, CHUNK_FALLBACK_COPY, ERROR_FALLBACK_COPY } from '../components/app/ErrorBoundary'
import { ROUTE_LOADING_LABEL, RouteLoading } from '../components/app/RouteLoading'
import { AppLayout } from '../components/layout/AppLayout'
import { ToastProvider } from '../components/ui/Toast'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'

const user: User = { id: 'u1', email: 'a@b.c', name: 'Ana', profile: { onboardingCompleted: true } }
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
const urlOf = (input: RequestInfo | URL) => (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)

function Boom(): never {
  throw new Error('boom')
}
const Fine = () => <p>Fine page content</p>

const ChunkFail = lazy(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module')))

function renderLayout(initial: string) {
  localStorage.setItem(TOKEN_KEY, 'test-token')
  localStorage.setItem(USER_KEY, JSON.stringify(user))
  return render(
    <MemoryRouter initialEntries={[initial]}>
      <AuthProvider>
        <ToastProvider>
          <BunnyBusProvider bus={createReactionBus()}>
            <AppErrorBoundary>
              <Routes>
                <Route element={<AppLayout />}>
                  <Route path="/health" element={<Boom />} />
                  <Route
                    path="/nutrition"
                    element={
                      <Suspense fallback={<RouteLoading />}>
                        <ChunkFail />
                      </Suspense>
                    }
                  />
                  <Route path="/life" element={<Fine />} />
                </Route>
              </Routes>
            </AppErrorBoundary>
          </BunnyBusProvider>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
}

// Layout renders the full header, nav and bunny runtime, so allow more than the 5 s default.
const TIMEOUT = 20_000

describe('lazy route loading', () => {
  it('shows a labelled status while the chunk loads, then the page', async () => {
    let resolve!: (m: { default: () => ReactElement }) => void
    const Page = lazy(() => new Promise<{ default: () => ReactElement }>((r) => (resolve = r)))
    render(
      <Suspense fallback={<RouteLoading />}>
        <Page />
      </Suspense>,
    )

    const status = screen.getByRole('status')
    expect(status).toHaveAttribute('data-testid', 'route-loading')
    expect(status).toHaveTextContent(`${ROUTE_LOADING_LABEL}…`)
    expect(screen.queryByText('Lazy page ready')).not.toBeInTheDocument()

    await act(async () => resolve({ default: () => <p>Lazy page ready</p> }))
    expect(await screen.findByText('Lazy page ready')).toBeInTheDocument()
    expect(screen.queryByTestId('route-loading')).not.toBeInTheDocument()
  })
})

describe('route isolation', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => (urlOf(input).startsWith('/api/me') ? json(user) : json([]))))
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('keeps the header and navigation usable when a route throws, and recovers on navigation', async () => {
    renderLayout('/health')

    expect(await screen.findByRole('heading', { name: ERROR_FALLBACK_COPY.heading })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Health' })).toBeInTheDocument()
    const links = screen.getAllByRole('link', { name: /My Life/ })
    expect(links.length).toBeGreaterThan(0)

    fireEvent.click(links[0])

    expect(await screen.findByText('Fine page content')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: ERROR_FALLBACK_COPY.heading })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'My Life' })).toBeInTheDocument()
  }, TIMEOUT)

  it('shows the chunk prompt for a failed lazy chunk with navigation intact', async () => {
    renderLayout('/nutrition')

    expect(await screen.findByRole('heading', { name: CHUNK_FALLBACK_COPY.heading })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: ERROR_FALLBACK_COPY.heading })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: CHUNK_FALLBACK_COPY.reload })).toBeInTheDocument()
    const nav = screen.getAllByRole('link', { name: /My Life/ })
    expect(nav.length).toBeGreaterThan(0)

    fireEvent.click(nav[0])
    expect(await screen.findByText('Fine page content')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: CHUNK_FALLBACK_COPY.heading })).not.toBeInTheDocument()
    expect(within(document.body).getByRole('heading', { level: 1, name: 'My Life' })).toBeInTheDocument()
  }, TIMEOUT)
})
