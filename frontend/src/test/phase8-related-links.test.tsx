/**
 * Phase 8 related-record links: Medical History links each seeded lab, appointment, hub note and
 * general note to its existing owning page through the real route table. Following a link opens the
 * owner, keeps health identifiers out of the URL, and makes no record write (no `medical_history` copy).
 */
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { ToastProvider } from '../components/ui/Toast'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { RELATED_HEALTH_ROUTES } from '../lib/medicalHistory'
import type { RecordView } from '../lib/records'

const profile = { onboardingCompleted: true, conditions: ['PCOS', 'Fatty liver'] }
const user: User = { id: 'u1', email: 'a@b.c', name: 'Ana', profile }
/** The user /api/me returns; follows the user last rendered so a refresh cannot swap the profile. */
let meUser: User = user
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })

const view = <T,>(id: string, type: string, date: string, data: T): RecordView<T> => ({
  id,
  type,
  clientId: null,
  date,
  data,
  createdAt: `${date}T10:00:00.000Z`,
  updatedAt: `${date}T10:00:00.000Z`,
})

const LAB = view('lab-seed-7f3', 'lab_result', '2025-11-05', { test: 'alt', value: 42, unit: 'U/L' })
const APPOINTMENT = view('appt-seed-9c1', 'appointment', '2025-11-06', {
  doctor: 'Dr Rao',
  kind: 'doctor',
  time: '09:30',
})
const PCOS_NOTE = view('note-pcos-seed', 'health_note', '2025-11-04', {
  hub: 'pcos',
  title: 'PCOS visit questions',
  body: 'Ask about cycle tracking.',
})
const LIVER_NOTE = view('note-liver-seed', 'health_note', '2025-11-03', {
  hub: 'liver',
  title: 'Liver diet questions',
  body: 'Ask about meal timing.',
})
const GENERAL_NOTE = view('note-general-seed', 'health_note', '2025-11-02', {
  title: 'General wellbeing note',
  body: 'A note without a hub.',
})

const SEEDED: Readonly<Record<string, readonly RecordView<unknown>[]>> = {
  lab_result: [LAB],
  appointment: [APPOINTMENT],
  health_note: [PCOS_NOTE, LIVER_NOTE, GENERAL_NOTE],
}
const SEEDED_IDENTIFIERS = [
  LAB.id, APPOINTMENT.id, PCOS_NOTE.id, LIVER_NOTE.id, GENERAL_NOTE.id,
  'Dr Rao', 'PCOS visit questions', 'Liver diet questions', 'General wellbeing note',
]

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

const requestMethod = (input: RequestInfo | URL, init?: RequestInit): string =>
  (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()

/** Read-only fake: `/api/me` returns the user; record lists return seeded rows by type. */
const fetchSpy = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
  const url = new URL(requestUrl(input), 'http://localhost')
  if (url.pathname.startsWith('/api/me')) return json(meUser)
  const match = /^\/api\/records\/([a-z_]+)$/.exec(url.pathname)
  return json(match ? SEEDED[match[1]] ?? [] : [])
})

function LocationProbe() {
  const location = useLocation()
  return <div data-testid="location-probe">{location.pathname + location.search + location.hash}</div>
}

function renderAt(route: string, who: User = user) {
  meUser = who
  localStorage.setItem(TOKEN_KEY, 'test-token')
  localStorage.setItem(USER_KEY, JSON.stringify(who))
  render(
    <MemoryRouter initialEntries={[{ pathname: '/splash', state: { from: route } }]}>
      <AuthProvider>
        <ToastProvider>
          <BunnyBusProvider bus={createReactionBus()}>
            <App />
            <LocationProbe />
          </BunnyBusProvider>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Skip' }))
}

const LINK_NAMES = {
  lab: /^ALT lab result, .*Open in Fatty Liver Health\.$/,
  appointment: /^Appointment with Dr Rao, .*Open in Appointments\.$/,
  pcosNote: /^PCOS visit questions, .*Open in PCOS Health\.$/,
  liverNote: /^Liver diet questions, .*Open in Fatty Liver Health\.$/,
  generalNote: /^General wellbeing note, .*Open in Health\.$/,
} as const

const EXPECTED_HREFS: Readonly<Record<keyof typeof LINK_NAMES, string>> = {
  lab: RELATED_HEALTH_ROUTES.labs,
  appointment: RELATED_HEALTH_ROUTES.appointments,
  pcosNote: RELATED_HEALTH_ROUTES.pcosNotes,
  liverNote: RELATED_HEALTH_ROUTES.liverNotes,
  generalNote: RELATED_HEALTH_ROUTES.healthNotesFallback,
}

interface LinkCase {
  key: keyof typeof LINK_NAMES
  path: string
  header: string
  ownerEvidence: () => Promise<unknown>
}

const OPTS = { timeout: 3000 }

const CASES: LinkCase[] = [
  {
    key: 'lab',
    path: '/health/fatty-liver-hub',
    header: 'Fatty Liver Hub',
    ownerEvidence: () => screen.findByRole('listitem', { name: 'ALT history' }, OPTS),
  },
  {
    key: 'appointment',
    path: '/life/appointments',
    header: 'Appointments',
    ownerEvidence: () => screen.findAllByRole('heading', { level: 3, name: /With Dr Rao/ }, OPTS),
  },
  {
    key: 'pcosNote',
    path: '/health/pcos-hub',
    header: 'PCOS Hub',
    ownerEvidence: () => screen.findByText('PCOS visit questions', {}, OPTS),
  },
  {
    key: 'liverNote',
    path: '/health/fatty-liver-hub',
    header: 'Fatty Liver Hub',
    ownerEvidence: () => screen.findByText('Liver diet questions', {}, OPTS),
  },
  {
    key: 'generalNote',
    path: '/health',
    header: 'Health',
    ownerEvidence: () => screen.findByRole('heading', { level: 2, name: 'Daily biomarkers & symptoms' }, OPTS),
  },
]

/** Validates: Requirements 8.18, 8.19, 8.20, 8.21, 8.22, 18.17 */
describe('Phase 8 Medical History related-record links', () => {
  beforeEach(() => vi.stubGlobal('fetch', fetchSpy))
  afterEach(() => {
    vi.unstubAllGlobals()
    fetchSpy.mockClear()
    localStorage.clear()
  })

  it.each(CASES)('$key link opens its existing owner at $path without a write', async ({ key, path, header, ownerEvidence }) => {
    const actor = userEvent.setup()
    renderAt('/health/medical-history')

    expect(await screen.findByRole('heading', { level: 1, name: 'Medical History' })).toBeInTheDocument()
    await screen.findByRole('link', { name: LINK_NAMES.lab }, OPTS)

    // Every seeded related record is a bare owner-route link: no id, title, query, or hash.
    for (const [name, pattern] of Object.entries(LINK_NAMES) as [keyof typeof LINK_NAMES, RegExp][]) {
      expect(screen.getByRole('link', { name: pattern })).toHaveAttribute('href', EXPECTED_HREFS[name])
    }
    expect(EXPECTED_HREFS[key]).toBe(path)

    await actor.click(screen.getByRole('link', { name: LINK_NAMES[key] }))

    expect(await screen.findByRole('heading', { level: 1, name: header }, OPTS)).toBeInTheDocument()
    expect(screen.getByTestId('location-probe')).toHaveTextContent(new RegExp(`^${path}$`))
    expect(screen.queryByRole('heading', { level: 1, name: 'Medical History' })).not.toBeInTheDocument()
    await ownerEvidence()

    const calls = fetchSpy.mock.calls.map(([input, init]) => ({
      url: requestUrl(input),
      method: requestMethod(input, init),
      body: typeof init?.body === 'string' ? init.body : '',
    }))
    // Related rows are read from their original type endpoints; History reads only its own list.
    for (const type of ['medical_history', 'lab_result', 'appointment', 'health_note']) {
      expect(calls.some((call) => new URL(call.url, 'http://localhost').pathname === `/api/records/${type}`)).toBe(true)
    }
    const writes = calls.filter((call) => call.method !== 'GET')
    expect(writes.filter((call) => /medical_history/.test(call.url))).toEqual([])
    // No record or file is created, changed, or deleted. The only write allowed is the app-wide
    // Unlock_Engine's `PATCH /api/me/profile` activity checkpoint, which predates Phase 8.
    expect(writes.filter((call) => !(call.method === 'PATCH' && call.url === '/api/me/profile'))).toEqual([])
    for (const call of calls) {
      const sent = decodeURIComponent(call.url) + call.body
      for (const identifier of SEEDED_IDENTIFIERS) expect(sent).not.toContain(identifier)
    }
  })

  it('links to hubs the user did not choose fall back to /health and the hubs are not found', async () => {
    renderAt('/health/medical-history', { ...user, profile: { onboardingCompleted: true, conditions: [] } })

    expect(await screen.findByRole('heading', { level: 1, name: 'Medical History' })).toBeInTheDocument()
    await screen.findByRole('link', { name: /^General wellbeing note, / }, OPTS)

    for (const name of [/^ALT lab result, /, /^PCOS visit questions, /, /^Liver diet questions, /, /^General wellbeing note, /]) {
      expect(screen.getByRole('link', { name })).toHaveAttribute('href', RELATED_HEALTH_ROUTES.healthNotesFallback)
    }
    expect(screen.getByRole('link', { name: LINK_NAMES.appointment })).toHaveAttribute('href', RELATED_HEALTH_ROUTES.appointments)
    expect(document.body.innerHTML).not.toContain('/health/pcos-hub')
    expect(document.body.innerHTML).not.toContain('/health/fatty-liver-hub')
  })
})
