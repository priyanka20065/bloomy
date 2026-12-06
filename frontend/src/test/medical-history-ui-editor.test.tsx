import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MEDICAL_HISTORY_EMERGENCY_NOTICE,
  MEDICAL_HISTORY_RECORD_NOTICE,
  MEDICAL_HISTORY_SAFETY_NOTICE,
  MEDICAL_HISTORY_SOURCE_NOTICE,
} from '../components/medical-history'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { addCalendarDays, CARE_OFFSET_HEADER, localDay } from '../lib/careTime'
import { MEDICAL_HISTORY_ACTION_ERRORS } from '../lib/hooks/useMedicalHistory'
import type { RecordView } from '../lib/records'
import { MedicalHistory } from '../pages/MedicalHistory'

// Editor, CRUD, and confirmation flows through the composed Medical History page. Field-level
// editor behavior (tab order, tag limits, kind switching) is unit-tested in HistoryEditor.test.tsx;
// these tests cover what reaches the Record API and what the page shows and focuses afterwards.

type StoredRecord = RecordView<Record<string, unknown>>
type WriteMethod = 'POST' | 'PUT' | 'DELETE'

interface ApiCall {
  method: string
  url: string
  headers: Readonly<Record<string, string>>
  body: Record<string, unknown> | null
}

const UI_TEST_TIMEOUT_MS = 20_000
const KEYBOARD_TEST_TIMEOUT_MS = 30_000

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const requestUrl = (input: RequestInfo | URL): string => {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

const isWrite = (method: string): method is WriteMethod =>
  method === 'POST' || method === 'PUT' || method === 'DELETE'

/**
 * In-memory Record API. History rows support create (idempotent by client id), update, and
 * delete; related lists are always empty. `failNext` makes the next write of one method fail.
 */
function fakeRecordApi(seed: readonly StoredRecord[] = []) {
  const calls: ApiCall[] = []
  const store: StoredRecord[] = structuredClone([...seed])
  const failures: Record<WriteMethod, number> = { POST: 0, PUT: 0, DELETE: 0 }
  let createdCount = 0
  let tick = 0
  const timestamp = () => new Date(Date.UTC(2024, 4, 1, 0, 0, (tick += 1))).toISOString()

  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = requestUrl(input)
    const method = init?.method ?? 'GET'
    const headers = { ...(init?.headers as Record<string, string> | undefined) }
    const body = typeof init?.body === 'string'
      ? JSON.parse(init.body) as Record<string, unknown>
      : null
    calls.push({ method, url, headers, body })

    const match = /^\/api\/records\/([a-z_]+)(?:\/([^/?]+))?$/.exec(url)
    if (!match) return json({ error: 'Unexpected request' }, 404)
    const [, type, id] = match
    if (method === 'GET') return json(type === 'medical_history' ? store : [])
    if (type !== 'medical_history') return json({ error: 'Unexpected write' }, 405)
    if (!isWrite(method)) return json({ error: 'Unexpected method' }, 405)
    if (failures[method] > 0) {
      failures[method] -= 1
      return json({ error: 'private server detail' }, 503)
    }

    if (method === 'POST') {
      const existing = store.find((record) => record.clientId === body?.clientId)
      if (existing) return json(existing)
      createdCount += 1
      const at = timestamp()
      const created: StoredRecord = {
        id: `created-${createdCount}`,
        type,
        clientId: String(body?.clientId),
        date: typeof body?.date === 'string' ? body.date : null,
        data: structuredClone(body?.data ?? {}) as Record<string, unknown>,
        createdAt: at,
        updatedAt: at,
      }
      store.push(created)
      return json(created)
    }

    const index = store.findIndex((record) => record.id === id)
    if (index < 0) return json({ error: 'missing' }, 404)
    if (method === 'DELETE') {
      store.splice(index, 1)
      return new Response(null, { status: 204 })
    }
    store[index] = {
      ...store[index],
      date: typeof body?.date === 'string' ? body.date : null,
      data: structuredClone(body?.data ?? {}) as Record<string, unknown>,
      updatedAt: timestamp(),
    }
    return json(store[index])
  }))

  return {
    store,
    failNext: (method: WriteMethod) => { failures[method] += 1 },
    writes: (method?: WriteMethod) =>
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

const migraine = historyRow('condition-1', {
  kind: 'condition',
  title: 'Migraine history',
  status: 'active',
}, '2020-03-15')
const kneeSurgery = historyRow('surgery-1', { kind: 'surgery', title: 'Knee surgery', year: 2015 })
const archivedSprain = historyRow('archived-1', {
  kind: 'injury',
  title: 'Ankle sprain',
  status: 'resolved',
  archived: true,
}, '2019-06-01')
const importedAllergy = historyRow('imported-1', {
  kind: 'allergy',
  title: 'Pollen allergy',
  status: 'unknown',
  severity: 'unknown',
  reaction: 'Sneezing',
  tags: ['seasonal', 'childhood'],
  source: 'profile_import',
}, '2015-04-02')

function renderPage() {
  localStorage.setItem(TOKEN_KEY, 'history-editor-token')
  localStorage.setItem(USER_KEY, JSON.stringify({
    id: 'user-1',
    email: 'history@example.com',
    name: 'History User',
    profile: { onboardingCompleted: true },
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

const card = (id: string): HTMLElement => {
  const element = document.querySelector<HTMLElement>(`[data-history-id="${id}"]`)
  if (element === null) throw new Error(`History card ${id} is not rendered`)
  return element
}

const entriesHeading = () => screen.getByRole('heading', { level: 2, name: 'Your history entries' })

/** The value a card shows after one of its "… entered" terms. */
const enteredValue = (root: HTMLElement, term: string): string | null =>
  within(root).getByText(term).nextElementSibling?.textContent ?? null

const inPoliteRegion = (text: string): boolean =>
  screen.getByText(text).closest('[aria-live="polite"]') !== null

const deviceOffset = (): string => String(-new Date().getTimezoneOffset())

/** Presses Tab (or Shift+Tab) until the target has focus, proving it is reachable without a pointer. */
async function tabTo(user: UserEvent, target: HTMLElement, shift = false): Promise<void> {
  for (let step = 0; step < 60 && document.activeElement !== target; step += 1) {
    await user.tab({ shift })
  }
  expect(target).toHaveFocus()
}

const SAFETY_NOTICES = [
  MEDICAL_HISTORY_SOURCE_NOTICE,
  MEDICAL_HISTORY_SAFETY_NOTICE,
  MEDICAL_HISTORY_RECORD_NOTICE,
  MEDICAL_HISTORY_EMERGENCY_NOTICE,
] as const

/** Wording that would claim clinical confirmation or give medical direction. */
const CLINICAL_CLAIM_OR_ADVICE =
  /\b(?:confirm\w*|verif\w*|validated|official\w*|clinically|diagnos\w*|prescri\w*|recommend\w*|advi[cs]\w*|treat\w*|therap\w*|dos(?:e|es|age|ing)|cure\w*|consult\w*|should)\b/i

/**
 * Visible text nodes plus accessible labels and placeholders. The required safety notices, which
 * deliberately say Bloomly does not diagnose or verify, are removed by exact match first. Fixture
 * entries use neutral wording, so any remaining match comes from generated copy.
 */
function generatedCopy(root: HTMLElement): string {
  const parts: string[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    parts.push(node.textContent ?? '')
  }
  for (const element of root.querySelectorAll('[aria-label], [placeholder]')) {
    parts.push(element.getAttribute('aria-label') ?? '', element.getAttribute('placeholder') ?? '')
  }
  let text = parts.join(' ')
  for (const notice of SAFETY_NOTICES) text = text.split(notice).join(' ')
  return text
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Medical History editor and entry actions', () => {
  /** Validates: Requirements 7.2, 7.3, 7.4, 7.6, 7.8, 7.13, 7.16, 7.17, 7.19, 8.1, 8.8, 15.13 */
  it('creates an allergy from every common and allergy field as one care write and shows it as user-entered', async () => {
    const user = userEvent.setup()
    const api = fakeRecordApi()
    renderPage()

    const add = await screen.findByRole('button', { name: 'Add history item' })
    await user.click(add)
    const dialog = within(screen.getByRole('dialog', { name: 'Add history item' }))
    expect(dialog.getByLabelText('Source: User-entered information')).toBeVisible()

    await user.selectOptions(dialog.getByRole('combobox', { name: /Kind/ }), 'allergy')
    await user.type(dialog.getByRole('textbox', { name: /Title/ }), '  Peanut allergy  ')
    await user.selectOptions(dialog.getByRole('combobox', { name: 'Status' }), 'active')
    await user.type(dialog.getByRole('textbox', { name: 'Reaction' }), 'Hives on arms')
    await user.selectOptions(dialog.getByRole('combobox', { name: 'Severity' }), 'severe')
    await user.type(dialog.getByLabelText('Year'), '2019')
    await user.click(dialog.getByRole('checkbox', { name: 'Date is uncertain' }))
    await user.type(dialog.getByRole('textbox', { name: 'Clinician' }), '  Dr Rivera  ')
    await user.type(dialog.getByRole('textbox', { name: 'Place' }), 'City clinic')
    await user.type(dialog.getByRole('textbox', { name: 'Notes' }), 'Avoid shared snacks.{Enter}Keep my own list.')
    const tags = dialog.getByRole('textbox', { name: 'Tags' })
    await user.type(tags, 'food{Enter}')
    await user.type(tags, '  outdoor  ')
    await user.click(dialog.getByRole('button', { name: 'Add tag' }))
    await user.click(dialog.getByRole('button', { name: 'Save history item' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(add).toHaveFocus())

    const posts = api.writes('POST')
    expect(posts).toHaveLength(1)
    expect(posts[0].url).toBe('/api/records/medical_history')
    expect(posts[0].headers[CARE_OFFSET_HEADER]).toBe(deviceOffset())
    expect(posts[0].body).toEqual({
      clientId: expect.any(String),
      date: null,
      data: {
        kind: 'allergy',
        title: 'Peanut allergy',
        status: 'active',
        year: 2019,
        dateUncertain: true,
        clinician: 'Dr Rivera',
        place: 'City clinic',
        notes: 'Avoid shared snacks.\nKeep my own list.',
        tags: ['food', 'outdoor'],
        archived: false,
        source: 'user_entered',
        reaction: 'Hives on arms',
        severity: 'severe',
      },
    })

    const saved = card('created-1')
    expect(within(saved).getByRole('heading', { level: 4, name: 'Peanut allergy' })).toBeInTheDocument()
    expect(within(saved).getByText('2019 · Date uncertain')).toBeInTheDocument()
    const classification = within(within(saved).getByLabelText('Entry classification'))
    expect(classification.getByText('Allergy')).toBeInTheDocument()
    expect(classification.getByText('Active')).toBeInTheDocument()
    expect(classification.getByLabelText('Source: User-entered information')).toBeInTheDocument()
    expect(enteredValue(saved, 'Clinician entered')).toBe('Dr Rivera')
    expect(enteredValue(saved, 'Place entered')).toBe('City clinic')
    expect(enteredValue(saved, 'Severity entered')).toBe('severe')
    expect(enteredValue(saved, 'Reaction entered')).toBe('Hives on arms')
    expect(enteredValue(saved, 'Notes entered')).toBe('Avoid shared snacks.\nKeep my own list.')
    expect(within(within(saved).getByRole('list', { name: 'Tags' })).getAllByRole('listitem')
      .map((item) => item.textContent)).toEqual(['food', 'outdoor'])
  }, UI_TEST_TIMEOUT_MS)

  /** Validates: Requirements 7.3, 7.5, 7.6, 7.8, 15.9 */
  it('blocks title, future-date, and year-range errors before any write, then saves an uncertain exact date', async () => {
    const user = userEvent.setup()
    const api = fakeRecordApi()
    renderPage()

    await user.click(await screen.findByRole('button', { name: 'Add history item' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Add history item' }))
    const title = dialog.getByRole('textbox', { name: /Title/ })
    const exactDate = dialog.getByLabelText('Exact date')
    const year = dialog.getByLabelText('Year')
    const save = dialog.getByRole('button', { name: 'Save history item' })

    await user.click(save)
    expect(title).toHaveAttribute('aria-invalid', 'true')
    expect(title).toHaveAccessibleDescription('Enter a title.')
    await waitFor(() => expect(title).toHaveFocus())

    await user.type(title, 'Broken wrist')
    expect(title).not.toHaveAttribute('aria-invalid')
    fireEvent.change(exactDate, { target: { value: addCalendarDays(localDay(), 1) } })
    await user.click(save)
    expect(exactDate).toHaveAttribute('aria-invalid', 'true')
    expect(exactDate).toHaveAccessibleDescription(/Exact date cannot be in the future\.$/)
    await waitFor(() => expect(exactDate).toHaveFocus())

    fireEvent.change(exactDate, { target: { value: '' } })
    const currentYear = Number(localDay().slice(0, 4))
    for (const outOfRange of ['999', String(currentYear + 1)]) {
      await user.clear(year)
      await user.type(year, outOfRange)
      await user.click(save)
      expect(year).toHaveAttribute('aria-invalid', 'true')
      expect(year).toHaveAccessibleDescription(
        new RegExp(`Enter a whole year from 1000 through ${currentYear}\\.$`),
      )
      await waitFor(() => expect(year).toHaveFocus())
    }
    expect(api.writes()).toEqual([])

    await user.clear(year)
    fireEvent.change(exactDate, { target: { value: '2021-02-03' } })
    await user.click(dialog.getByRole('checkbox', { name: 'Date is uncertain' }))
    await user.click(save)

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    const posts = api.writes('POST')
    expect(posts).toHaveLength(1)
    expect(posts[0].body).toMatchObject({
      date: '2021-02-03',
      data: { title: 'Broken wrist', dateUncertain: true },
    })
    expect(posts[0].body?.data).not.toHaveProperty('year')
    expect(within(card('created-1')).getByText('February 3, 2021 · Date uncertain')).toBeInTheDocument()
  }, UI_TEST_TIMEOUT_MS)

  /** Validates: Requirements 7.2, 7.3, 7.6, 7.13, 7.18, 7.19, 8.1, 8.8, 15.13, 16.4, 16.5, 16.6 */
  it('edits a profile-imported allergy into a condition, keeps the draft after a failed save, and keeps its source on retry', async () => {
    const user = userEvent.setup()
    const api = fakeRecordApi([importedAllergy])
    renderPage()

    const edit = await screen.findByRole('button', { name: 'Edit Pollen allergy' })
    const saved = card('imported-1')
    expect(within(saved).getByLabelText('Source: Profile-imported information')).toBeVisible()

    await user.click(edit)
    const dialog = within(screen.getByRole('dialog', { name: 'Edit history item' }))
    expect(dialog.getByLabelText('Source: Profile-imported information')).toBeVisible()
    expect(dialog.getByRole('textbox', { name: 'Reaction' })).toHaveValue('Sneezing')
    const exactDate = dialog.getByLabelText('Exact date')
    expect(exactDate).toHaveValue('2015-04-02')

    await user.selectOptions(dialog.getByRole('combobox', { name: /Kind/ }), 'condition')
    expect(dialog.queryByRole('textbox', { name: 'Reaction' })).not.toBeInTheDocument()
    const title = dialog.getByRole('textbox', { name: /Title/ })
    await user.clear(title)
    await user.type(title, 'Hay fever')
    await user.selectOptions(dialog.getByRole('combobox', { name: 'Status' }), 'ongoing')
    fireEvent.change(exactDate, { target: { value: '' } })
    await user.type(dialog.getByLabelText('Year'), '2014')
    await user.click(dialog.getByRole('button', { name: 'Remove tag childhood' }))
    await user.type(dialog.getByRole('textbox', { name: 'Tags' }), 'spring{Enter}')
    await user.type(dialog.getByRole('textbox', { name: 'Clinician' }), 'Dr Chen')

    api.failNext('PUT')
    const save = dialog.getByRole('button', { name: 'Save history item' })
    await user.click(save)

    expect(await dialog.findByRole('alert')).toHaveTextContent(MEDICAL_HISTORY_ACTION_ERRORS.update)
    expect(dialog.getByRole('combobox', { name: /Kind/ })).toHaveValue('condition')
    expect(title).toHaveValue('Hay fever')
    expect(dialog.getByRole('combobox', { name: 'Status' })).toHaveValue('ongoing')
    expect(exactDate).toHaveValue('')
    expect(dialog.getByLabelText('Year')).toHaveValue(2014)
    expect(dialog.getByRole('textbox', { name: 'Clinician' })).toHaveValue('Dr Chen')
    expect(dialog.getByRole('list', { name: 'Added tags' })).toHaveTextContent(/seasonal.*spring/)
    expect(dialog.queryByRole('button', { name: 'Remove tag childhood' })).not.toBeInTheDocument()
    // The last saved record stays authoritative behind the open editor.
    expect(within(saved).getByRole('heading', { level: 4, name: 'Pollen allergy' })).toBeInTheDocument()
    expect(within(saved).getByText('April 2, 2015')).toBeInTheDocument()
    expect(enteredValue(saved, 'Reaction entered')).toBe('Sneezing')
    expect(screen.queryByText('History item saved.')).not.toBeInTheDocument()

    await user.click(save)

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(edit).toHaveFocus())
    expect(edit).toHaveAccessibleName('Edit Hay fever')

    const puts = api.writes('PUT')
    expect(puts).toHaveLength(2)
    expect(puts[1].url).toBe('/api/records/medical_history/imported-1')
    expect(puts[1].headers[CARE_OFFSET_HEADER]).toBe(deviceOffset())
    expect(puts[1].body).toEqual(puts[0].body)
    // Allergy-only fields leave with the kind change; source and archive state are preserved.
    expect(puts[1].body).toEqual({
      date: null,
      data: {
        kind: 'condition',
        title: 'Hay fever',
        status: 'ongoing',
        year: 2014,
        dateUncertain: false,
        clinician: 'Dr Chen',
        tags: ['seasonal', 'spring'],
        archived: false,
        source: 'profile_import',
      },
    })

    expect(within(saved).getByRole('heading', { level: 4, name: 'Hay fever' })).toBeInTheDocument()
    expect(within(saved).getByText('2014')).toBeInTheDocument()
    const classification = within(within(saved).getByLabelText('Entry classification'))
    expect(classification.getByText('Condition')).toBeInTheDocument()
    expect(classification.getByText('Ongoing')).toBeInTheDocument()
    expect(classification.getByLabelText('Source: Profile-imported information')).toBeInTheDocument()
    expect(within(saved).queryByText('Reaction entered')).not.toBeInTheDocument()
    expect(enteredValue(saved, 'Clinician entered')).toBe('Dr Chen')
    expect(inPoliteRegion('History item saved.')).toBe(true)
  }, UI_TEST_TIMEOUT_MS)

  /** Validates: Requirements 8.1, 15.10, 15.11, 16.5, 16.6 */
  it('keeps a failed archive authoritative, then archives from Try again and moves focus to the entries heading', async () => {
    const user = userEvent.setup()
    const api = fakeRecordApi([migraine, kneeSurgery])
    renderPage()

    const archive = await screen.findByRole('button', { name: 'Archive Migraine history' })
    api.failNext('PUT')
    await user.click(archive)

    const retry = await screen.findByRole('button', { name: 'Try again' })
    expect(retry).toHaveAccessibleDescription(MEDICAL_HISTORY_ACTION_ERRORS.archive)
    expect(screen.getAllByText(MEDICAL_HISTORY_ACTION_ERRORS.archive)
      .some((element) => element.closest('[aria-live="polite"]') !== null)).toBe(true)
    expect(renderedIds()).toEqual(['condition-1', 'surgery-1'])
    expect(within(card('condition-1')).queryByText('Archived')).not.toBeInTheDocument()
    expect(screen.queryByText('History item archived.')).not.toBeInTheDocument()

    await user.click(retry)

    await waitFor(() => expect(renderedIds()).toEqual(['surgery-1']))
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    expect(inPoliteRegion('History item archived.')).toBe(true)
    await waitFor(() => expect(entriesHeading()).toHaveFocus())

    const puts = api.writes('PUT')
    expect(puts.map((call) => call.url)).toEqual([
      '/api/records/medical_history/condition-1',
      '/api/records/medical_history/condition-1',
    ])
    expect(puts[1].body).toEqual(puts[0].body)
    expect(puts[1].body).toEqual({
      date: '2020-03-15',
      data: {
        kind: 'condition',
        title: 'Migraine history',
        status: 'active',
        archived: true,
        source: 'user_entered',
      },
    })
  }, UI_TEST_TIMEOUT_MS)

  /** Validates: Requirements 8.1, 8.8, 8.23, 15.6, 15.12, 15.13 */
  it('reaches create, edit, archive, restore, and confirmed delete with the keyboard alone and restores focus', async () => {
    const user = userEvent.setup()
    const api = fakeRecordApi([archivedSprain])
    renderPage()

    // Create.
    const add = await screen.findByRole('button', { name: 'Add history item' })
    await tabTo(user, add)
    await user.keyboard('{Enter}')
    let dialog = screen.getByRole('dialog', { name: 'Add history item' })
    expect(within(dialog).getByRole('textbox', { name: /Title/ })).toHaveFocus()
    await user.keyboard('Seasonal asthma')
    // Shift+Tab from the first fields wraps inside the dialog to its last control.
    await tabTo(user, within(dialog).getByRole('button', { name: 'Save history item' }), true)
    await user.keyboard('{Enter}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(add).toHaveFocus())

    // Edit: Escape closes without a write and returns focus; a second pass saves.
    const edit = screen.getByRole('button', { name: 'Edit Seasonal asthma' })
    await tabTo(user, edit)
    await user.keyboard('{Enter}')
    expect(screen.getByRole('dialog', { name: 'Edit history item' })).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(edit).toHaveFocus()
    expect(api.writes('PUT')).toHaveLength(0)

    await user.keyboard('{Enter}')
    dialog = screen.getByRole('dialog', { name: 'Edit history item' })
    const title = within(dialog).getByRole('textbox', { name: /Title/ })
    expect(title).toHaveFocus()
    await user.keyboard('{End}, mild')
    expect(title).toHaveValue('Seasonal asthma, mild')
    await tabTo(user, within(dialog).getByRole('button', { name: 'Save history item' }), true)
    await user.keyboard('{Enter}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(edit).toHaveFocus())
    expect(edit).toHaveAccessibleName('Edit Seasonal asthma, mild')

    // Archive: the entry leaves the current view, so focus moves to the entries heading.
    await tabTo(user, screen.getByRole('button', { name: 'Archive Seasonal asthma, mild' }))
    await user.keyboard('{Enter}')
    await waitFor(() => expect(renderedIds()).toEqual([]))
    await waitFor(() => expect(entriesHeading()).toHaveFocus())
    expect(inPoliteRegion('History item archived.')).toBe(true)

    // The browser operates a native select from the keyboard. jsdom cannot open its picker, so the
    // change event it produces is dispatched once Tab has reached the control.
    const archiveFilter = screen.getByLabelText('Archive')
    await tabTo(user, archiveFilter)
    fireEvent.change(archiveFilter, { target: { value: 'archived' } })
    expect(renderedIds()).toEqual(['archived-1', 'created-1'])

    // Restore.
    await tabTo(user, screen.getByRole('button', { name: 'Restore Ankle sprain' }))
    await user.keyboard('{Enter}')
    await waitFor(() => expect(renderedIds()).toEqual(['created-1']))
    await waitFor(() => expect(entriesHeading()).toHaveFocus())
    expect(inPoliteRegion('History item restored.')).toBe(true)

    // Delete needs an explicit confirmation, which starts on the safe choice.
    await tabTo(user, screen.getByRole('button', { name: 'Delete Seasonal asthma, mild' }))
    await user.keyboard('{Enter}')
    dialog = screen.getByRole('alertdialog', { name: 'Delete history item?' })
    expect(within(dialog).getByRole('button', { name: 'Keep it' })).toHaveFocus()
    expect(within(dialog).getByLabelText('Source: User-entered information')).toBeInTheDocument()
    expect(dialog).not.toHaveTextContent('choose Archive instead')
    expect(api.writes('DELETE')).toHaveLength(0)
    await user.tab()
    expect(within(dialog).getByRole('button', { name: 'Yes, delete' })).toHaveFocus()
    await user.keyboard('{Enter}')

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(renderedIds()).toEqual([])
    await waitFor(() => expect(entriesHeading()).toHaveFocus())
    expect(inPoliteRegion('History item deleted.')).toBe(true)

    expect(api.writes().map(({ method, url }) => `${method} ${url}`)).toEqual([
      'POST /api/records/medical_history',
      'PUT /api/records/medical_history/created-1',
      'PUT /api/records/medical_history/created-1',
      'PUT /api/records/medical_history/archived-1',
      'DELETE /api/records/medical_history/created-1',
    ])
    expect(api.store.map(({ id, data }) => [id, data.archived])).toEqual([['archived-1', false]])
  }, KEYBOARD_TEST_TIMEOUT_MS)

  /** Validates: Requirements 7.19, 8.8, 8.23, 13.8, 15.13 */
  it('labels every entry by source and keeps page, editor, and delete copy free of clinical-confirmation or advice wording', async () => {
    const user = userEvent.setup()
    fakeRecordApi([migraine, importedAllergy])
    renderPage()

    const add = await screen.findByRole('button', { name: 'Add history item' })
    for (const notice of SAFETY_NOTICES) expect(screen.getByText(notice)).toBeInTheDocument()
    expect(renderedIds()).toHaveLength(2)
    for (const id of renderedIds()) {
      expect(card(id).querySelectorAll('[data-history-source]')).toHaveLength(1)
    }
    expect(within(card('condition-1')).getByLabelText('Source: User-entered information')).toBeVisible()
    expect(within(card('imported-1')).getByLabelText('Source: Profile-imported information')).toBeVisible()
    // Each scan is checked for known copy first, so an empty scan cannot pass.
    const pageCopy = generatedCopy(document.body)
    expect(pageCopy).toContain('Read-only links to visits stored in Appointments.')
    expect(pageCopy).toContain('Source: Profile-imported information')
    expect(pageCopy).not.toMatch(CLINICAL_CLAIM_OR_ADVICE)

    await user.click(add)
    let dialog = screen.getByRole('dialog', { name: 'Add history item' })
    await user.selectOptions(within(dialog).getByRole('combobox', { name: /Kind/ }), 'allergy')
    expect(within(dialog).getByRole('group', { name: 'Allergy details' })).toBeInTheDocument()
    expect(generatedCopy(dialog)).toContain('Choose only what was entered or imported for this item.')
    expect(generatedCopy(dialog)).not.toMatch(CLINICAL_CLAIM_OR_ADVICE)
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(add).toHaveFocus()

    await user.click(screen.getByRole('button', { name: 'Edit Pollen allergy' }))
    dialog = screen.getByRole('dialog', { name: 'Edit history item' })
    expect(within(dialog).getByLabelText('Source: Profile-imported information')).toBeVisible()
    expect(generatedCopy(dialog)).toContain('When did this happen?')
    expect(generatedCopy(dialog)).not.toMatch(CLINICAL_CLAIM_OR_ADVICE)
    await user.keyboard('{Escape}')

    await user.click(screen.getByRole('button', { name: 'Delete Pollen allergy' }))
    dialog = screen.getByRole('alertdialog', { name: 'Delete history item?' })
    expect(within(dialog).getByText('Allergy')).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Source: Profile-imported information')).toBeVisible()
    expect(dialog).toHaveTextContent('choose Archive instead')
    expect(generatedCopy(dialog)).toContain('This cannot be undone.')
    expect(generatedCopy(dialog)).not.toMatch(CLINICAL_CLAIM_OR_ADVICE)
  }, UI_TEST_TIMEOUT_MS)
})
