import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import {
  MEDICAL_HISTORY_ACTION_ERRORS,
  MEDICAL_HISTORY_LOAD_ERROR,
} from '../lib/hooks/useMedicalHistory'
import type { RecordView } from '../lib/records'
import { MedicalHistory } from '../pages/MedicalHistory'

type StoredRecord = RecordView<Record<string, unknown>>

interface ApiCall {
  method: string
  url: string
  body: Record<string, unknown> | null
}

interface FakeOptions {
  history?: StoredRecord[]
  /** Holds the first History list response until `releaseHistoryList` is called. */
  holdHistoryList?: boolean
  historyListFailures?: number
  createFailures?: number
  deleteFailures?: number
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const requestUrl = (input: RequestInfo | URL): string => {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

/** In-memory Record API: History rows are writable, related lists are always empty. */
function fakeApi(options: FakeOptions = {}) {
  const calls: ApiCall[] = []
  const store: StoredRecord[] = structuredClone(options.history ?? [])
  let listFailures = options.historyListFailures ?? 0
  let createFailures = options.createFailures ?? 0
  let deleteFailures = options.deleteFailures ?? 0
  let releaseHistoryList = () => {}
  const listHeld = options.holdHistoryList
    ? new Promise<void>((resolve) => { releaseHistoryList = () => resolve() })
    : Promise.resolve()
  let sequence = 0

  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = requestUrl(input)
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string'
      ? JSON.parse(init.body) as Record<string, unknown>
      : null
    calls.push({ method, url, body })

    const match = /^\/api\/records\/([a-z_]+)(?:\/([^?]+))?/.exec(url)
    if (!match) return json({ error: 'Unexpected request' }, 404)
    const [, type, id] = match
    if (type !== 'medical_history') {
      return method === 'GET' ? json([]) : json({ error: 'Unexpected write' }, 405)
    }

    if (method === 'GET') {
      await listHeld
      if (listFailures > 0) {
        listFailures -= 1
        return json({ error: 'private server detail' }, 503)
      }
      return json(store)
    }

    if (method === 'POST') {
      if (createFailures > 0) {
        createFailures -= 1
        return json({ error: 'private server detail' }, 503)
      }
      const existing = store.find((record) => record.clientId === body?.clientId)
      if (existing) return json(existing)
      sequence += 1
      const created: StoredRecord = {
        id: `created-${sequence}`,
        type,
        clientId: String(body?.clientId),
        date: typeof body?.date === 'string' ? body.date : null,
        data: structuredClone(body?.data ?? {}) as Record<string, unknown>,
        createdAt: '2024-05-01T00:00:00.000Z',
        updatedAt: '2024-05-01T00:00:00.000Z',
      }
      store.push(created)
      return json(created)
    }

    if (method === 'DELETE') {
      if (deleteFailures > 0) {
        deleteFailures -= 1
        return json({ error: 'private server detail' }, 500)
      }
      const index = store.findIndex((record) => record.id === id)
      if (index < 0) return json({ error: 'missing' }, 404)
      store.splice(index, 1)
      return new Response(null, { status: 204 })
    }

    return json({ error: 'Unexpected method' }, 405)
  }))

  return {
    calls,
    store,
    releaseHistoryList: () => releaseHistoryList(),
    writes: (method?: string) =>
      calls.filter((call) => call.method !== 'GET' && (method === undefined || call.method === method)),
  }
}

const historyRow = (
  id: string,
  data: Record<string, unknown>,
  date: string | null = null,
): StoredRecord => ({
  id,
  type: 'medical_history',
  clientId: null,
  date,
  data: { archived: false, source: 'user_entered', ...data },
  createdAt: '2024-01-01T00:00:00.000Z',
  updatedAt: '2024-01-01T00:00:00.000Z',
})

const condition = historyRow('condition-1', {
  kind: 'condition',
  title: 'Migraine history',
  status: 'active',
}, '2020-03-15')
const allergy = historyRow('allergy-1', {
  kind: 'allergy',
  title: 'Pollen allergy',
  status: 'unknown',
  year: 2018,
  severity: 'mild',
})
const archivedInjury = historyRow('archived-1', {
  kind: 'injury',
  title: 'Ankle sprain',
  status: 'resolved',
  archived: true,
}, '2019-06-01')
const surgery = historyRow('surgery-1', {
  kind: 'surgery',
  title: 'Knee surgery',
  year: 2015,
})

function renderPage(profile: Record<string, unknown> = {}) {
  localStorage.setItem(TOKEN_KEY, 'history-page-token')
  localStorage.setItem(USER_KEY, JSON.stringify({
    id: 'user-1',
    email: 'history@example.com',
    name: 'History User',
    profile: { onboardingCompleted: true, ...profile },
  }))
  return render(
    <MemoryRouter initialEntries={['/health/medical-history']}>
      <AuthProvider>
        <BunnyBusProvider bus={createReactionBus()}>
          <MedicalHistory />
        </BunnyBusProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
}

const renderedIds = (): string[] =>
  [...document.querySelectorAll<HTMLElement>('[data-history-id]')]
    .map((element) => element.dataset.historyId ?? '')

const card = (id: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[data-history-id="${id}"]`)

const entriesHeading = () => screen.getByRole('heading', { level: 2, name: 'Your history entries' })

afterEach(() => {
  vi.unstubAllGlobals()
})

/** Validates: Requirements 1.2, 8.1, 8.2, 8.23, 15.12, 15.13, 16.2, 16.4, 16.5, 16.12 */
describe('Medical History page', () => {
  it('moves from a loading state to summaries, current-entry views, related sections, and actions', async () => {
    const user = userEvent.setup()
    const api = fakeApi({ history: [condition, allergy, archivedInjury], holdHistoryList: true })
    renderPage({ conditions: ['Asthma'] })

    expect(screen.getByRole('status', { name: 'Loading your medical history' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add history item' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Import from profile' })).not.toBeInTheDocument()

    api.releaseHistoryList()

    expect(await screen.findByRole('button', { name: 'Add history item' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Import from profile' })).toBeEnabled()
    expect(screen.queryByRole('status', { name: 'Loading your medical history' })).not.toBeInTheDocument()

    const summaries = screen.getByTestId('medical-history-summary-cards')
    const summaryLink = within(summaries).getByRole('link', { name: /^Migraine history\./ })
    const anchorTarget = document.getElementById(summaryLink.getAttribute('href')!.slice(1))
    expect(anchorTarget).toHaveAttribute('data-history-id', 'condition-1')
    expect(within(summaries).getByRole('link', { name: /^Pollen allergy\./ })).toBeInTheDocument()

    expect(screen.getByLabelText('Archive')).toHaveValue('current')
    expect(renderedIds()).toEqual(['condition-1', 'allergy-1'])
    expect(screen.getByText(
      '1 archived entry is not shown in the summaries or categories. To review or restore it, choose Archived only in the Archive filter.',
    )).toBeInTheDocument()

    await user.selectOptions(screen.getByLabelText('Archive'), 'archived')
    expect(renderedIds()).toEqual(['archived-1'])
    expect(within(card('archived-1')!).getByText('Archived')).toBeInTheDocument()
    expect(within(card('archived-1')!).getByRole('button', { name: 'Restore Ankle sprain' })).toBeEnabled()

    expect(screen.getByRole('heading', { level: 2, name: 'Related health records' })).toBeInTheDocument()
    expect(await screen.findByText('No lab result links are available.')).toBeInTheDocument()
    expect(api.writes()).toEqual([])
  })

  it('shows a retryable error state, then a distinct empty state with only safe actions', async () => {
    const user = userEvent.setup()
    const api = fakeApi({ historyListFailures: 1 })
    renderPage()

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(MEDICAL_HISTORY_LOAD_ERROR)
    expect(screen.queryByRole('button', { name: 'Add history item' })).not.toBeInTheDocument()
    expect(screen.queryByText('No history entries yet')).not.toBeInTheDocument()

    await user.click(within(alert).getByRole('button', { name: 'Try again' }))

    expect(await screen.findByRole('heading', { name: 'No history entries yet' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(entriesHeading()).toHaveFocus()
    expect(screen.getByRole('button', { name: 'Add history item' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Import from profile' })).not.toBeInTheDocument()
    expect(api.calls.filter((call) =>
      call.method === 'GET' && call.url.startsWith('/api/records/medical_history'))).toHaveLength(2)
    expect(api.writes()).toEqual([])
  })

  it('requires explicit delete confirmation, keeps the entry when deletion fails, and returns focus', async () => {
    const user = userEvent.setup()
    const api = fakeApi({ history: [condition, surgery], deleteFailures: 1 })
    renderPage()

    const trigger = await screen.findByRole('button', { name: 'Delete Migraine history' })
    await user.click(trigger)

    let dialog = screen.getByRole('alertdialog', { name: 'Delete history item?' })
    expect(within(dialog).getByText('Migraine history')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Keep it' })).toHaveFocus()
    expect(api.writes('DELETE')).toHaveLength(0)

    await user.click(within(dialog).getByRole('button', { name: 'Keep it' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
    expect(api.writes('DELETE')).toHaveLength(0)

    await user.click(trigger)
    dialog = screen.getByRole('alertdialog', { name: 'Delete history item?' })
    await user.click(within(dialog).getByRole('button', { name: 'Yes, delete' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(MEDICAL_HISTORY_ACTION_ERRORS.delete)
    expect(api.writes('DELETE')).toHaveLength(1)
    expect(card('condition-1')).toBeInTheDocument()

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
    expect(renderedIds()).toEqual(['condition-1', 'surgery-1'])

    await user.click(trigger)
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Yes, delete' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(renderedIds()).toEqual(['surgery-1'])
    expect(api.writes('DELETE').map((call) => call.url)).toEqual([
      '/api/records/medical_history/condition-1',
      '/api/records/medical_history/condition-1',
    ])
    expect(screen.getByText('History item deleted.').closest('[aria-live="polite"]')).not.toBeNull()
    expect(entriesHeading()).toHaveFocus()
  })

  it('keeps a failed new entry in the editor and retries it without creating a duplicate', async () => {
    const user = userEvent.setup()
    const api = fakeApi({ createFailures: 1 })
    renderPage()

    const add = await screen.findByRole('button', { name: 'Add history item' })
    await user.click(add)
    const dialog = screen.getByRole('dialog', { name: 'Add history item' })
    const title = within(dialog).getByRole('textbox', { name: /Title/ })
    await user.type(title, 'Seasonal asthma')
    await user.click(within(dialog).getByRole('button', { name: 'Save history item' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(MEDICAL_HISTORY_ACTION_ERRORS.create)
    expect(title).toHaveValue('Seasonal asthma')
    expect(screen.queryByText('History item added.')).not.toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Save history item' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(add).toHaveFocus()
    expect(screen.getByRole('heading', { level: 4, name: 'Seasonal asthma' })).toBeInTheDocument()
    expect(screen.getByText('History item added.').closest('[aria-live="polite"]')).not.toBeNull()

    const posts = api.writes('POST')
    expect(posts).toHaveLength(2)
    expect(posts[1].body?.clientId).toBe(posts[0].body?.clientId)
    expect(api.store).toHaveLength(1)
  })
})
