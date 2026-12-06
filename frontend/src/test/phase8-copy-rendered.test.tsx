/**
 * Rendered Phase 8 copy audit: no out-of-scope control names on the three screens, and
 * User_Entered_Content is checked apart from generated copy inside a visibly labelled card.
 *
 * **Validates: Requirements 1.5, 7.19, 8.8, 8.9, 8.10, 13.1–13.12**
 */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { ToastProvider } from '../components/ui/Toast'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { medicalClaims, outOfScopeControls } from './phase8-copy-patterns'

const user: User = { id: 'u1', email: 'a@b.c', name: 'Ana', profile: { onboardingCompleted: true } }
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
const requestUrl = (input: RequestInfo | URL): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url

/** User_Entered_Content that would fail the generated-copy deny list on purpose. */
const USER_TITLE = 'Take 500 mg to treat your diagnosis'
const userRow = {
  id: 'history-1',
  type: 'medical_history',
  clientId: null,
  date: '2020-03-15',
  data: { kind: 'condition', title: USER_TITLE, status: 'resolved', archived: false, source: 'user_entered' },
  createdAt: '2024-01-01T00:00:00.000Z',
  updatedAt: '2024-01-01T00:00:00.000Z',
}

function renderAt(route: string, history: unknown[] = []) {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = requestUrl(input)
    if (url.startsWith('/api/me')) return json(user)
    return json(url.startsWith('/api/records/medical_history') ? history : [])
  }))
  localStorage.setItem(TOKEN_KEY, 'test-token')
  localStorage.setItem(USER_KEY, JSON.stringify(user))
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

/** Accessible names of every control, with the user's own text removed. */
const controlNames = (): string[] =>
  [...screen.queryAllByRole('button'), ...screen.queryAllByRole('link'), ...screen.queryAllByRole('checkbox')]
    .map((el) => `${el.getAttribute('aria-label') ?? ''} ${el.textContent ?? ''}`.split(USER_TITLE).join(' '))

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('Phase 8 rendered copy', () => {
  it.each([
    ['/health/medicines', 'Medicines', 'No medicines yet'],
    ['/health/medical-history', 'Medical History', 'Your history entries'],
    ['/life/private-vault', 'Private Vault', 'Unlock'],
  ])('%s shows no AI, OCR, summary, sharing, cloud, or notification control', async (route, title, ready) => {
    renderAt(route)
    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
    expect((await screen.findAllByText(ready)).length).toBeGreaterThan(0)

    expect(controlNames().flatMap((name) => outOfScopeControls(name).map((label) => `${label}: ${name}`))).toEqual([])
    expect(outOfScopeControls(document.body.textContent ?? '')).toEqual([])
    expect(medicalClaims(document.body.textContent ?? '')).toEqual([])
    // Mounts the whole App through splash routing; slow under full-suite load.
  }, 20_000)

  it('keeps User_Entered_Content visibly labelled and audits it apart from generated copy', async () => {
    renderAt('/health/medical-history', [userRow])
    const titles = await screen.findAllByText(USER_TITLE)

    // The user's words are shown verbatim, even though the generated-copy deny list rejects them.
    expect(medicalClaims(USER_TITLE).length).toBeGreaterThan(0)
    const card = document.querySelector<HTMLElement>('[data-history-id="history-1"]')!
    expect(titles.some((title) => card.contains(title))).toBe(true)
    expect(within(card).getByLabelText('Source: User-entered information')).toBeVisible()

    // Everything else on the page is generated copy and still passes the deny list.
    const generated = (document.body.textContent ?? '').split(USER_TITLE).join(' ')
    expect(medicalClaims(generated)).toEqual([])
    expect(outOfScopeControls(generated)).toEqual([])
    expect(controlNames().flatMap(outOfScopeControls)).toEqual([])
  })
})
