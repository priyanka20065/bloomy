import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MEDICINE_DELETE_LOGS_NOTICE } from '../components/medicines/MedicineDeleteDialog'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { localDay } from '../lib/careTime'
import { MEDICINES_LOAD_ERROR } from '../lib/hooks/useMedicines'
import type { RecordView } from '../lib/records'
import { Medicines } from '../pages/Medicines'

type Row = RecordView<Record<string, unknown>>
type Body = { clientId?: string; date?: string | null; data: Record<string, unknown> }

const MED_ID = '123e4567-e89b-12d3-a456-426614174001'
const PROHIBITED = /dose|dosage|strength|amount|quantity|unit/i
const ADVICE = /you should|we recommend|recommended|best time|missed dose|double up|increase|decrease|take it with/i
const SAVE_FAILED = 'We could not save this medicine. Your draft is still here. Try again.'

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const medicineRow = (data: Record<string, unknown>, id = MED_ID): Row => ({
  id,
  type: 'medicine',
  clientId: `medicine-${id}`,
  date: null,
  data: { kind: 'medicine', status: 'active', ...data },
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

interface FakeOptions { medicines?: Row[]; logs?: Row[]; hold?: boolean; listFailures?: number; createFailures?: number }

/** In-memory Record API for medicines and their logs that records every write body. */
function fakeApi(options: FakeOptions = {}) {
  let medicines = structuredClone(options.medicines ?? [])
  const logs = structuredClone(options.logs ?? [])
  let { listFailures = 0, createFailures = 0 } = options
  let release = () => {}
  const held = options.hold ? new Promise<void>((resolve) => { release = resolve }) : Promise.resolve()
  const posts: Body[] = []
  const puts: Body[] = []
  const deletes: string[] = []
  let sequence = 0

  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'https://bloomly.test')
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Body : null
    if (url.pathname === '/api/me/profile' && method === 'PATCH') return json({ ...body })
    if (method === 'GET' && url.pathname === '/api/records/medicine') {
      await held
      if (listFailures > 0) {
        listFailures -= 1
        return json({ error: 'private server detail' }, 503)
      }
      return json(medicines)
    }
    if (method === 'GET' && url.pathname === '/api/records/medicine_log') return json(logs)
    if (method === 'GET') return json([])
    if (method === 'POST' && url.pathname === '/api/records/medicine' && body) {
      posts.push(body)
      if (createFailures > 0) {
        createFailures -= 1
        return json({ error: 'private server detail' }, 503)
      }
      sequence += 1
      const row: Row = {
        ...medicineRow(body.data, `323e4567-e89b-12d3-a456-42661417500${sequence}`),
        clientId: String(body.clientId),
        date: body.date ?? null,
        data: body.data,
      }
      medicines = [...medicines, row]
      return json(row)
    }
    const byId = /^\/api\/records\/medicine\/([\w-]+)$/.exec(url.pathname)
    if (byId && method === 'PUT' && body) {
      puts.push(body)
      const current = medicines.find((row) => row.id === byId[1])
      if (!current) return json({ error: 'missing' }, 404)
      const saved: Row = { ...current, date: body.date ?? null, data: body.data, updatedAt: '2026-01-02T00:00:00.000Z' }
      medicines = medicines.map((row) => (row.id === saved.id ? saved : row))
      return json(saved)
    }
    if (byId && method === 'DELETE') {
      deletes.push(byId[1])
      medicines = medicines.filter((row) => row.id !== byId[1])
      return new Response(null, { status: 204 })
    }
    return json({ error: 'Unexpected request' }, 404)
  }))

  return { release: () => release(), posts, puts, deletes }
}

function renderPage() {
  localStorage.setItem(TOKEN_KEY, 'medicines-ui-crud-token')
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

/** Presses Tab (or Shift+Tab) until `target` has focus, proving it is reachable by keyboard. */
async function tabTo(user: UserEvent, target: HTMLElement, backwards = false) {
  for (let i = 0; i < 80 && document.activeElement !== target; i += 1) {
    await user.keyboard(backwards ? '{Shift>}{Tab}{/Shift}' : '{Tab}')
  }
  expect(target).toHaveFocus()
}

/** Opens Add medicine with the keyboard and types a name into the focused Name field. */
async function openAddWithKeyboard(user: UserEvent, name: string) {
  await tabTo(user, await screen.findByRole('button', { name: 'Add medicine' }))
  await user.keyboard('{Enter}')
  const dialog = await screen.findByRole('dialog', { name: 'Add medicine' })
  const nameInput = within(dialog).getByRole('textbox', { name: /Name/ })
  await waitFor(() => expect(nameInput).toHaveFocus())
  await user.keyboard(name)
  return dialog
}

async function saveWithKeyboard(user: UserEvent, dialog: HTMLElement) {
  await tabTo(user, within(dialog).getByRole('button', { name: 'Save medicine' }))
  await user.keyboard('{Enter}')
}

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

/** Validates: Requirements 2.17, 3.8, 3.9, 5.1, 5.3, 5.17, 13.1, 13.2, 15.6, 16.1, 16.4, 16.5 */
describe('Medicines UI management', () => {
  it('moves from loading to empty, and from a list error through keyboard retry to a populated page', async () => {
    const user = userEvent.setup()
    const api = fakeApi({ hold: true })
    const { unmount } = renderPage()
    expect(screen.getByRole('status', { name: 'Loading your medicines' })).toBeInTheDocument()
    api.release()
    expect(await screen.findByRole('heading', { name: 'No medicines yet' })).toBeInTheDocument()
    unmount()

    fakeApi({
      listFailures: 1,
      medicines: [medicineRow({ name: 'Morning routine', scheduleMode: 'scheduled', times: ['08:00'] })],
    })
    renderPage()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(MEDICINES_LOAD_ERROR)
    await tabTo(user, within(alert).getByRole('button', { name: 'Try again' }))
    await user.keyboard('{Enter}')

    const active = await screen.findByRole('region', { name: 'Active' })
    expect(within(active).getByText('Morning routine')).toBeInTheDocument()
    // Upcoming covers future days, whose logging controls stay disabled and say why.
    const upcoming = screen.getByRole('region', { name: 'Upcoming' })
    const marks = within(upcoming).getAllByRole('button', { name: /Mark taken/ })
    expect(marks.some((button) => (button as HTMLButtonElement).disabled)).toBe(true)
    expect(within(upcoming).getAllByText('Logging opens on this day.').length).toBeGreaterThan(0)
  })

  it('adds a scheduled medicine with two times, chosen weekdays, and dates using only the keyboard', async () => {
    const user = userEvent.setup()
    const api = fakeApi()
    renderPage()
    const dialog = await openAddWithKeyboard(user, 'Iron')

    await tabTo(user, within(dialog).getByLabelText('Routine time 1'))
    await user.keyboard('08:00')
    await tabTo(user, within(dialog).getByRole('button', { name: 'Add routine time' }))
    await user.keyboard('{Enter}')
    const second = within(dialog).getByLabelText('Routine time 2')
    await waitFor(() => expect(second).toHaveFocus())
    await user.keyboard('20:00')

    await tabTo(user, within(dialog).getByRole('radio', { name: 'Every day' }))
    await user.keyboard('{ArrowRight}')
    expect(within(dialog).getByRole('radio', { name: 'Selected days' })).toBeChecked()
    for (const day of ['Monday', 'Wednesday']) {
      await tabTo(user, within(dialog).getByRole('checkbox', { name: day }))
      await user.keyboard(' ')
    }
    await tabTo(user, within(dialog).getByLabelText('Start date'))
    await user.keyboard('2026-01-01')
    await tabTo(user, within(dialog).getByLabelText('End date'))
    await user.keyboard('2026-06-30')
    expect(within(dialog).getByText('Stored routine times apply from 2026-01-01 through 2026-06-30.')).toBeInTheDocument()
    await saveWithKeyboard(user, dialog)

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add medicine' })).not.toBeInTheDocument())
    expect(api.posts).toHaveLength(1)
    expect(api.posts[0]).toMatchObject({
      date: '2026-01-01',
      data: { name: 'Iron', scheduleMode: 'scheduled', times: ['08:00', '20:00'], weekdays: [1, 3], endDate: '2026-06-30' },
    })
    expect(await screen.findByRole('region', { name: 'Active' })).toHaveTextContent('Stored routine times: 08:00, 20:00')
  })

  it('edits a medicine name with the keyboard and keeps its stored schedule', async () => {
    const user = userEvent.setup()
    const api = fakeApi({ medicines: [medicineRow({ name: 'Zinc', scheduleMode: 'scheduled', times: ['09:00'], weekdays: [2] })] })
    renderPage()

    await tabTo(user, await screen.findByRole('button', { name: 'Edit Zinc' }))
    await user.keyboard('{Enter}')
    const dialog = await screen.findByRole('dialog', { name: 'Edit medicine' })
    const name = within(dialog).getByRole('textbox', { name: /Name/ })
    await waitFor(() => expect(name).toHaveFocus())
    await user.keyboard('{Backspace}{Backspace}{Backspace}{Backspace}Zinc evening')
    expect(within(dialog).getByRole('checkbox', { name: 'Tuesday' })).toBeChecked()
    await saveWithKeyboard(user, dialog)

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(api.puts).toHaveLength(1)
    expect(api.puts[0].data).toMatchObject({ name: 'Zinc evening', times: ['09:00'], weekdays: [2] })
    expect(await screen.findByRole('button', { name: 'Edit Zinc evening' })).toBeInTheDocument()
  })

  it('archives and restores with the keyboard, keeping focus on the moved card control', async () => {
    const user = userEvent.setup()
    const api = fakeApi({ medicines: [medicineRow({ name: 'Vitamin D', kind: 'supplement', scheduleMode: 'as_needed' })] })
    renderPage()

    await tabTo(user, await screen.findByRole('button', { name: 'Archive Vitamin D' }))
    await user.keyboard('{Enter}')
    const archived = await screen.findByRole('list', { name: 'Archived' })
    const restore = await within(archived).findByRole('button', { name: 'Restore Vitamin D' })
    await waitFor(() => expect(restore).toHaveFocus())

    await user.keyboard('{Enter}')
    const active = await screen.findByRole('list', { name: 'Active' })
    const archive = await within(active).findByRole('button', { name: 'Archive Vitamin D' })
    await waitFor(() => expect(archive).toHaveFocus())
    expect(api.puts.map((put) => put.data.status)).toEqual(['archived', 'active'])
  })

  it('discloses deleted logs, keeps the medicine on Escape, and deletes only after keyboard confirmation', async () => {
    const user = userEvent.setup()
    const api = fakeApi({
      medicines: [medicineRow({ name: 'Vitamin D', kind: 'supplement', scheduleMode: 'as_needed' })],
      logs: [logRow(1), logRow(2)],
    })
    renderPage()

    const trigger = await screen.findByRole('button', { name: 'Delete Vitamin D' })
    await tabTo(user, trigger)
    await user.keyboard('{Enter}')
    let dialog = await screen.findByRole('alertdialog', { name: 'Delete Vitamin D?' })
    await waitFor(() => expect(dialog).toHaveAccessibleDescription(/including the 2 logs loaded on this page/))
    expect(dialog).toHaveTextContent(MEDICINE_DELETE_LOGS_NOTICE.replace('.', ''))
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Keep medicine' })).toHaveFocus())
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(api.deletes).toHaveLength(0)
    await waitFor(() => expect(trigger).toHaveFocus())

    await user.keyboard('{Enter}')
    dialog = await screen.findByRole('alertdialog', { name: 'Delete Vitamin D?' })
    await tabTo(user, within(dialog).getByRole('button', { name: 'Delete medicine and logs' }))
    await user.keyboard('{Enter}')

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(api.deletes).toEqual([MED_ID])
    expect(await screen.findByRole('heading', { name: 'No medicines yet' })).toBeInTheDocument()
  })

  it('switches to As needed with arrow keys and omits stored times and weekdays from the saved record', async () => {
    const user = userEvent.setup()
    const api = fakeApi()
    renderPage()
    const dialog = await openAddWithKeyboard(user, 'Allergy relief')

    await tabTo(user, within(dialog).getByLabelText('Routine time 1'))
    await user.keyboard('07:15')
    await tabTo(user, within(dialog).getByRole('radio', { name: 'Every day' }))
    await user.keyboard('{ArrowRight}')
    await tabTo(user, within(dialog).getByRole('radio', { name: 'At routine times' }), true)
    await user.keyboard('{ArrowRight}')
    expect(within(dialog).getByRole('radio', { name: 'As needed' })).toBeChecked()
    expect(within(dialog).queryByLabelText('Routine time 1')).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('checkbox', { name: 'Monday' })).not.toBeInTheDocument()
    await saveWithKeyboard(user, dialog)

    await waitFor(() => expect(api.posts).toHaveLength(1))
    expect(api.posts[0].data).toMatchObject({ name: 'Allergy relief', scheduleMode: 'as_needed' })
    expect(api.posts[0].data).not.toHaveProperty('times')
    expect(api.posts[0].data).not.toHaveProperty('weekdays')
  })

  it('explains an end date before the start date and blocks the save until it is fixed', async () => {
    const user = userEvent.setup()
    const api = fakeApi()
    renderPage()
    const dialog = await openAddWithKeyboard(user, 'Magnesium')
    await tabTo(user, within(dialog).getByLabelText('Routine time 1'))
    await user.keyboard('21:00')
    await tabTo(user, within(dialog).getByLabelText('Start date'))
    await user.keyboard('2026-02-01')
    const end = within(dialog).getByLabelText('End date')
    await tabTo(user, end)
    await user.keyboard('2026-01-15')
    expect(end).toHaveAttribute('min', '2026-02-01')
    expect(within(dialog).getByText(/The end date 2026-01-15 is before the start date 2026-02-01/)).toBeInTheDocument()

    await saveWithKeyboard(user, dialog)
    expect(within(dialog).getByText('End date must be on or after the start date.')).toBeInTheDocument()
    await waitFor(() => expect(end).toHaveFocus())
    expect(end).toHaveAttribute('aria-invalid', 'true')
    expect(api.posts).toHaveLength(0)

    await user.keyboard('{Backspace>10/}2026-03-01')
    expect(end).toHaveValue('2026-03-01')
    await saveWithKeyboard(user, dialog)
    await waitFor(() => expect(api.posts).toHaveLength(1))
    expect(api.posts[0]).toMatchObject({ date: '2026-02-01', data: { endDate: '2026-03-01' } })
  })

  it('keeps the dialog and every typed value after a failed save, then retries with the same client id', async () => {
    const user = userEvent.setup()
    const api = fakeApi({ createFailures: 1 })
    renderPage()
    const dialog = await openAddWithKeyboard(user, 'Omega 3')
    await tabTo(user, within(dialog).getByLabelText('Routine time 1'))
    await user.keyboard('08:30')
    await tabTo(user, within(dialog).getByRole('textbox', { name: 'Note' }))
    await user.keyboard('With breakfast')
    await saveWithKeyboard(user, dialog)

    expect((await within(dialog).findAllByText(/Your draft is still here/)).length).toBeGreaterThan(0)
    expect(screen.getByRole('dialog', { name: 'Add medicine' })).toBe(dialog)
    expect(within(dialog).getByRole('textbox', { name: /Name/ })).toHaveValue('Omega 3')
    expect(within(dialog).getByLabelText('Routine time 1')).toHaveValue('08:30')
    expect(within(dialog).getByRole('textbox', { name: 'Note' })).toHaveValue('With breakfast')

    await saveWithKeyboard(user, dialog)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.queryByText(SAVE_FAILED)).not.toBeInTheDocument()
    expect(api.posts).toHaveLength(2)
    expect(api.posts[1].clientId).toBe(api.posts[0].clientId)
    expect(await screen.findByRole('region', { name: 'Active' })).toHaveTextContent('Omega 3')
  })

  it('offers no dose, strength, amount, or unit control and no advice copy on the page or in the editor', async () => {
    const user = userEvent.setup()
    fakeApi({ medicines: [medicineRow({ name: 'Iron', scheduleMode: 'scheduled', times: ['08:00'] })] })
    renderPage()
    const dialog = await openAddWithKeyboard(user, 'Check')
    await tabTo(user, within(dialog).getByRole('radio', { name: 'Every day' }))
    await user.keyboard('{ArrowRight}')
    expect(within(dialog).getByRole('checkbox', { name: 'Sunday' })).toBeInTheDocument()

    expect(screen.queryByLabelText(PROHIBITED)).not.toBeInTheDocument()
    const controls = document.querySelectorAll<HTMLInputElement>('input, select, textarea')
    expect(controls.length).toBeGreaterThan(5)
    for (const control of controls) {
      const labels = Array.from(control.labels ?? []).map((label) => label.textContent ?? '')
      for (const text of [...labels, control.name, control.id, control.getAttribute('aria-label') ?? '']) {
        expect(text).not.toMatch(PROHIBITED)
      }
    }
    expect(document.body.textContent).not.toMatch(ADVICE)
  })
})
