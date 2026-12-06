import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { MEDICINE_ACTION_ERRORS, MEDICINES_LOAD_ERROR } from '../lib/hooks/useMedicines'
import { MEDICAL_SAFETY_NOTICE, SCHEDULE_STORAGE_NOTICE } from '../lib/medicines'
import type { RecordView } from '../lib/records'
import { Medicines } from '../pages/Medicines'

type StoredRow = RecordView<Record<string, unknown>>

interface FakeOptions {
  medicines?: StoredRow[]
  /** Holds the first medicine list response until `release` is called. */
  holdMedicineList?: boolean
  medicineListFailures?: number
  createFailures?: number
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const requestUrl = (input: RequestInfo | URL): string => {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

/** In-memory Record and Profile API for the medicine and medicine_log types. */
function fakeApi(options: FakeOptions = {}) {
  const stores: Record<string, StoredRow[]> = {
    medicine: structuredClone(options.medicines ?? []),
    medicine_log: [],
  }
  let listFailures = options.medicineListFailures ?? 0
  let createFailures = options.createFailures ?? 0
  let release = () => {}
  const held = options.holdMedicineList
    ? new Promise<void>((resolve) => { release = () => resolve() })
    : Promise.resolve()
  let sequence = 0
  const posts: unknown[] = []

  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(requestUrl(input), 'https://bloomly.test')
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : null
    if (url.pathname === '/api/me/profile' && method === 'PATCH') return json({ ...body })
    const match = /^\/api\/records\/(medicine_log|medicine|med_log)$/.exec(url.pathname)
    if (!match) return json({ error: 'Unexpected request' }, 404)
    const type = match[1]

    if (method === 'GET') {
      if (type === 'medicine') {
        await held
        if (listFailures > 0) {
          listFailures -= 1
          return json({ error: 'private server detail' }, 503)
        }
      }
      return json(structuredClone(stores[type] ?? []))
    }
    if (method === 'POST' && body) {
      posts.push(body)
      if (createFailures > 0) {
        createFailures -= 1
        return json({ error: 'private server detail' }, 503)
      }
      sequence += 1
      const row: StoredRow = {
        id: `123e4567-e89b-12d3-a456-${String(426614175000 + sequence)}`,
        type,
        clientId: String(body.clientId),
        date: typeof body.date === 'string' ? body.date : null,
        data: structuredClone(body.data) as Record<string, unknown>,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      }
      stores[type].push(row)
      return json(row)
    }
    return json({ error: 'Unexpected method' }, 405)
  }))

  return { release: () => release(), posts }
}

const medicineRow = (id: string, data: Record<string, unknown>): StoredRow => ({
  id,
  type: 'medicine',
  clientId: `medicine-${id}`,
  date: null,
  data: { kind: 'medicine', status: 'active', ...data },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

function renderPage(profile: Record<string, unknown> = {}) {
  localStorage.setItem(TOKEN_KEY, 'medicines-page-token')
  localStorage.setItem(USER_KEY, JSON.stringify({
    id: 'user-1',
    email: 'medicines@example.com',
    name: 'Medicine User',
    profile: { onboardingCompleted: true, ...profile },
  }))
  return render(
    <MemoryRouter initialEntries={['/health/medicines']}>
      <AuthProvider>
        <BunnyBusProvider bus={createReactionBus()}>
          <Medicines />
        </BunnyBusProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

/** Validates: Requirements 1.1, 3.11, 5.1, 5.15, 16.1, 16.4, 16.5, 16.12 */
describe('Medicines page', () => {
  it('shows the safety and storage notices with a loading state, then an empty state with an import offer', async () => {
    const api = fakeApi({ holdMedicineList: true })
    renderPage({ medicines: ['Vitamin D'] })

    expect(screen.getByRole('heading', { level: 2, name: 'Medicines' })).toBeInTheDocument()
    expect(screen.getByText(MEDICAL_SAFETY_NOTICE)).toBeInTheDocument()
    expect(screen.getByText(SCHEDULE_STORAGE_NOTICE)).toBeInTheDocument()
    expect(screen.getByRole('status', { name: 'Loading your medicines' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add medicine' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Import from profile' })).not.toBeInTheDocument()

    api.release()

    expect(await screen.findByRole('heading', { name: 'No medicines yet' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add medicine' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Import from profile' })).toBeEnabled()
    expect(screen.queryByRole('status', { name: 'Loading your medicines' })).not.toBeInTheDocument()
  })

  it('shows a list error with a retry control that reloads into the empty state', async () => {
    const user = userEvent.setup()
    fakeApi({ medicineListFailures: 1 })
    renderPage()

    const alert = await screen.findByRole('alert')
    expect(within(alert).getByText(MEDICINES_LOAD_ERROR)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'No medicines yet' })).not.toBeInTheDocument()

    await user.click(within(alert).getByRole('button', { name: 'Try again' }))

    expect(await screen.findByRole('heading', { name: 'No medicines yet' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('renders Today, Upcoming, as-needed, Active, Archived, summary, and History sections when populated', async () => {
    fakeApi({
      medicines: [
        medicineRow('123e4567-e89b-12d3-a456-426614174001', {
          name: 'Morning routine', scheduleMode: 'scheduled', times: ['08:00'],
        }),
        medicineRow('123e4567-e89b-12d3-a456-426614174002', {
          name: 'Evening tea', kind: 'supplement', scheduleMode: 'as_needed',
        }),
        medicineRow('123e4567-e89b-12d3-a456-426614174003', {
          name: 'Old routine', scheduleMode: 'as_needed', status: 'archived',
        }),
      ],
    })
    renderPage()

    const active = await screen.findByRole('region', { name: 'Active' })
    for (const name of ['Today', 'Upcoming', 'As-needed medicines', 'Archived', 'Logging summary', 'History']) {
      expect(screen.getByRole('heading', { level: 2, name })).toBeInTheDocument()
    }
    expect(within(active).getByText('Morning routine')).toBeInTheDocument()
    expect(within(active).getByRole('button', { name: 'Edit Evening tea' })).toBeInTheDocument()
    const archived = screen.getByRole('region', { name: 'Archived' })
    expect(within(archived).getByText('Old routine')).toBeInTheDocument()
    expect(within(active).queryByText('Old routine')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add medicine' })).toBeEnabled()
    expect(screen.queryByRole('heading', { name: 'No medicines yet' })).not.toBeInTheDocument()
  })

  it('keeps the add dialog open with the draft after a failed save, then saves on retry', async () => {
    const user = userEvent.setup()
    const api = fakeApi({ createFailures: 1 })
    renderPage()

    await user.click(await screen.findByRole('button', { name: 'Add medicine' }))
    const dialog = screen.getByRole('dialog', { name: 'Add medicine' })
    await user.type(within(dialog).getByRole('textbox', { name: /Name/ }), 'Iron')
    fireEvent.change(within(dialog).getByLabelText('Routine time 1'), { target: { value: '08:00' } })
    await user.click(within(dialog).getByRole('button', { name: 'Save medicine' }))

    expect((await within(dialog).findAllByText(MEDICINE_ACTION_ERRORS.create)).length).toBeGreaterThan(0)
    expect(screen.getByRole('dialog', { name: 'Add medicine' })).toBe(dialog)
    expect(within(dialog).getByRole('textbox', { name: /Name/ })).toHaveValue('Iron')

    await user.click(within(dialog).getByRole('button', { name: 'Save medicine' }))

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add medicine' })).not.toBeInTheDocument())
    expect(await screen.findByRole('region', { name: 'Active' })).toHaveTextContent('Iron')
    // The retry reuses the failed request's client id, so the server cannot create a duplicate.
    expect(api.posts).toHaveLength(2)
    const [first, second] = api.posts as Array<{ clientId: string }>
    expect(second.clientId).toBe(first.clientId)
  })
})
