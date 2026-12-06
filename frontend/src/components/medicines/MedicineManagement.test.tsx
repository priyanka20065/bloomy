import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TOKEN_KEY, USER_KEY } from '../../lib/api'
import { AuthProvider } from '../../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../../lib/bunny/reactionBus'
import { localDay } from '../../lib/careTime'
import { MEDICINE_ACTION_ERRORS } from '../../lib/hooks/useMedicines'
import type { RecordView } from '../../lib/records'
import { Medicines } from '../../pages/Medicines'
import { MEDICINE_DELETE_LOGS_NOTICE } from './MedicineDeleteDialog'

type Row = RecordView<Record<string, unknown>>
const MED_ID = '123e4567-e89b-12d3-a456-426614174001'

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const OTHER_ID = '123e4567-e89b-12d3-a456-426614174002'

const medicineRow = (status: 'active' | 'archived', id = MED_ID, name = 'Vitamin D'): Row => ({
  id,
  type: 'medicine',
  clientId: `medicine-${id}`,
  date: null,
  data: { name, kind: 'supplement', scheduleMode: 'as_needed', status },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

const logRow = (n: number): Row => ({
  id: `223e4567-e89b-12d3-a456-42661417400${n}`,
  type: 'medicine_log',
  clientId: `as-needed-${n}`,
  date: localDay(new Date()),
  data: { medicineId: MED_ID, status: 'taken', loggedAt: new Date(Date.now() - 60_000).toISOString() },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

interface FakeOptions { status?: 'active' | 'archived'; logs?: number; failLogs?: boolean; deleteFailures?: number }

/** In-memory Record API for one medicine and its logs, counting PUT and DELETE requests. */
function fakeApi({ status = 'active', logs = 0, failLogs = false, deleteFailures = 0 }: FakeOptions = {}) {
  // A second medicine keeps both lists on the page after Vitamin D is deleted.
  const other = medicineRow('active', OTHER_ID, 'Omega 3')
  let medicines: Row[] = [medicineRow(status), other]
  const calls = { put: 0, delete: 0 }
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'https://bloomly.test')
    const method = init?.method ?? 'GET'
    if (url.pathname === '/api/me/profile' && method === 'PATCH') return json(JSON.parse(String(init?.body)))
    if (method === 'GET' && url.pathname === '/api/records/medicine') return json(medicines)
    if (method === 'GET' && url.pathname === '/api/records/medicine_log') {
      return failLogs ? json({ error: 'down' }, 503) : json(Array.from({ length: logs }, (_, i) => logRow(i + 1)))
    }
    if (method === 'GET') return json([])
    if (url.pathname === `/api/records/medicine/${MED_ID}` && method === 'PUT') {
      calls.put += 1
      const body = JSON.parse(String(init?.body)) as { data: Record<string, unknown> }
      const saved = { ...medicineRow(status), data: body.data, updatedAt: '2026-01-02T00:00:00.000Z' }
      medicines = [saved, other]
      return json(saved)
    }
    if (url.pathname === `/api/records/medicine/${MED_ID}` && method === 'DELETE') {
      calls.delete += 1
      if (deleteFailures > 0) {
        deleteFailures -= 1
        return json({ error: 'down' }, 503)
      }
      medicines = [other]
      return new Response(null, { status: 204 })
    }
    return json({ error: 'Unexpected request' }, 404)
  }))
  return calls
}

function renderPage() {
  localStorage.setItem(TOKEN_KEY, 'medicine-management-token')
  localStorage.setItem(USER_KEY, JSON.stringify({
    id: 'user-1',
    email: 'medicines@example.com',
    name: 'Medicine User',
    profile: { onboardingCompleted: true, structuredMedicines: true },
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

const section = (name: string) => screen.getByRole('list', { name })

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('medicine management', () => {
  it('archives an active medicine and moves focus to its Restore control', async () => {
    const calls = fakeApi()
    renderPage()
    const archive = await screen.findByRole('button', { name: 'Archive Vitamin D' })
    expect(archive.className).toContain('min-h-11')
    expect(archive.className).toContain('min-w-11')
    await userEvent.click(archive)
    const restore = await within(section('Archived')).findByRole('button', { name: 'Restore Vitamin D' })
    expect(calls.put).toBe(1)
    await waitFor(() => expect(restore).toHaveFocus())
  })

  it('restores an archived medicine to the Active list', async () => {
    const calls = fakeApi({ status: 'archived' })
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Restore Vitamin D' }))
    expect(await within(section('Active')).findByRole('button', { name: 'Archive Vitamin D' })).toBeInTheDocument()
    expect(calls.put).toBe(1)
  })

  it('discloses the loaded log count, and Cancel never calls delete', async () => {
    const calls = fakeApi({ logs: 2 })
    renderPage()
    const trigger = await screen.findByRole('button', { name: 'Delete Vitamin D' })
    await userEvent.click(trigger)
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete Vitamin D?' })
    await waitFor(() => expect(dialog).toHaveAccessibleDescription(/including the 2 logs loaded on this page/))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep medicine' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(calls.delete).toBe(0)
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it('states no number when logs failed to load, then focuses the section heading after deletion', async () => {
    const calls = fakeApi({ logs: 3, failLogs: true })
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Vitamin D' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveAccessibleDescription(MEDICINE_DELETE_LOGS_NOTICE)
    expect(dialog.textContent).not.toMatch(/\d+ logs?/)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete medicine and logs' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(calls.delete).toBe(1)
    expect(within(section('Active')).queryByText('Vitamin D')).toBeNull()
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Active' })).toHaveFocus())
  })

  it('keeps the card with a quiet retry after a failed delete and returns focus to Delete', async () => {
    const calls = fakeApi({ deleteFailures: 1 })
    renderPage()
    const trigger = await screen.findByRole('button', { name: 'Delete Vitamin D' })
    await userEvent.click(trigger)
    const dialog = await screen.findByRole('alertdialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete medicine and logs' }))
    const message = await screen.findByText(MEDICINE_ACTION_ERRORS.remove)
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(message.closest('[role="alert"]')).toBeNull()
    expect(within(section('Active')).getByText('Vitamin D')).toBeInTheDocument()
    await waitFor(() => expect(trigger).toHaveFocus())
    await userEvent.click(within(section('Active')).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(within(section('Active')).queryByText('Vitamin D')).toBeNull())
    expect(calls.delete).toBe(2)
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Active' })).toHaveFocus())
  })
})
