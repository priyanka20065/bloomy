import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HISTORY_KIND_LABELS } from '../components/medical-history'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import {
  MEDICAL_HISTORY_ACTION_ERRORS,
  MEDICAL_HISTORY_LOAD_ERROR,
  RELATED_HISTORY_LOAD_ERRORS,
} from '../lib/hooks/useMedicalHistory'
import {
  filterMedicalHistory,
  groupMedicalCategories,
  historyImportClientId,
  historySummaries,
  projectRelatedHealthRecords,
  RELATED_HEALTH_ROUTES,
  sortMedicalTimeline,
  type HistoryQuery,
  type MedicalHistoryRecord,
  type RelatedHealthSection,
} from '../lib/medicalHistory'
import type { RecordView } from '../lib/records'
import { MedicalHistory } from '../pages/MedicalHistory'

// Profile import, organization views, and related-record links through the composed Medical
// History page. Every rendered order is compared with the pure projection for the same fixtures.

type StoredRecord = RecordView<Record<string, unknown>>

interface ApiCall {
  method: string
  url: string
  body: Record<string, unknown> | null
}

interface FakeOptions {
  history?: readonly StoredRecord[]
  related?: readonly StoredRecord[]
  /** Failing list responses per record type, used up in request order. */
  listFailures?: Readonly<Partial<Record<string, number>>>
  /** 1-based ordinals of POST requests that fail with a 503. */
  failingPosts?: readonly number[]
}

const UI_TEST_TIMEOUT_MS = 20_000

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const requestUrl = (input: RequestInfo | URL): string => {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

const recordType = (url: string): string | null =>
  /^\/api\/records\/([a-z_]+)(?:[/?]|$)/.exec(url)?.[1] ?? null

/**
 * In-memory Record API. Every record type can be listed. Only `medical_history` accepts writes,
 * and POST is idempotent by client id. A write to any other type is recorded and rejected.
 */
function fakeApi(options: FakeOptions = {}) {
  const calls: ApiCall[] = []
  const store: StoredRecord[] = structuredClone([...(options.history ?? []), ...(options.related ?? [])])
  const listFailures: Partial<Record<string, number>> = { ...options.listFailures }
  const failingPosts = new Set(options.failingPosts ?? [])
  let postCount = 0
  let createdCount = 0

  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = requestUrl(input)
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string'
      ? JSON.parse(init.body) as Record<string, unknown>
      : null
    calls.push({ method, url, body })

    const type = recordType(url)
    if (type === null) return json({ error: 'Unexpected request' }, 404)
    if (method === 'GET') {
      const failures = listFailures[type] ?? 0
      if (failures > 0) {
        listFailures[type] = failures - 1
        return json({ error: 'private server detail' }, 503)
      }
      return json(store.filter((row) => row.type === type))
    }
    if (type !== 'medical_history' || method !== 'POST') {
      return json({ error: 'Unexpected write' }, 405)
    }

    postCount += 1
    if (failingPosts.has(postCount)) return json({ error: 'private server detail' }, 503)
    const existing = store.find((row) => row.type === type && row.clientId === body?.clientId)
    if (existing) return json(existing)
    createdCount += 1
    const at = new Date(Date.UTC(2024, 5, createdCount)).toISOString()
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
  }))

  return {
    calls,
    store,
    writes: () => calls.filter((call) => call.method !== 'GET'),
    /** GET request count per record type. */
    lists: () => calls.reduce<Record<string, number>>((counts, call) => {
      const type = recordType(call.url)
      if (call.method === 'GET' && type !== null) counts[type] = (counts[type] ?? 0) + 1
      return counts
    }, {}),
  }
}

const historyRow = (
  id: string,
  data: Record<string, unknown>,
  date: string | null = null,
  createdAt = '2024-01-01T00:00:00.000Z',
): StoredRecord => ({
  id,
  type: 'medical_history',
  clientId: null,
  date,
  data: { archived: false, source: 'user_entered', ...data },
  createdAt,
  updatedAt: createdAt,
})

/** Exact-date, year-only, undated, same-day, and archived entries. Summaries keep this API order. */
const HISTORY: readonly StoredRecord[] = [
  historyRow('cond-active', {
    kind: 'condition',
    title: 'Migraine history',
    status: 'active',
    clinician: 'Dr Rivera',
    place: 'Lakeside Clinic',
    tags: ['neuro'],
  }, '2024-04-20'),
  historyRow('allergy-year', {
    kind: 'allergy',
    title: 'Pollen allergy',
    status: 'unknown',
    year: 2024,
    dateUncertain: true,
    severity: 'mild',
    tags: ['seasonal'],
  }),
  historyRow('cond-ongoing', { kind: 'condition', title: 'Hypertension', status: 'ongoing', year: 2019 }),
  historyRow('cond-resolved', { kind: 'condition', title: 'Childhood eczema', status: 'resolved' }, '2010-06-01'),
  historyRow('cond-archived', {
    kind: 'condition',
    title: 'Old back pain',
    status: 'active',
    archived: true,
    tags: ['back'],
  }, '2023-02-02'),
  historyRow('allergy-archived', { kind: 'allergy', title: 'Penicillin allergy', status: 'unknown', archived: true }),
  historyRow('allergy-undated', { kind: 'allergy', title: 'Dust allergy', status: 'active' }, null, '2024-03-01T00:00:00.000Z'),
  historyRow('surgery-same-day', { kind: 'surgery', title: 'Knee surgery', status: 'resolved' }, '2024-04-20', '2024-05-01T00:00:00.000Z'),
  historyRow('procedure-undated', { kind: 'procedure', title: 'Dental cleaning' }, null, '2024-03-01T00:00:00.000Z'),
  historyRow('vacc-year', {
    kind: 'vaccination',
    title: 'Tetanus booster',
    year: 2024,
    notes: 'Given at the PHARMACY counter.',
  }, null, '2024-02-01T00:00:00.000Z'),
]

/** The flattened records the hook derives from HISTORY, for pure-projection comparisons. */
const ITEMS: readonly MedicalHistoryRecord[] = HISTORY.map((row) => ({
  ...row.data,
  id: row.id,
  date: row.date,
  clientId: row.clientId,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
}) as unknown as MedicalHistoryRecord)

const relatedRow = (
  id: string,
  type: string,
  date: string,
  data: Record<string, unknown>,
): StoredRecord => ({
  id,
  type,
  clientId: null,
  date,
  data,
  createdAt: '2024-01-01T00:00:00.000Z',
  updatedAt: '2024-01-01T00:00:00.000Z',
})

/** One valid row for each owning route, plus malformed rows that must not become links. */
const RELATED: readonly StoredRecord[] = [
  relatedRow('lab-alt', 'lab_result', '2026-03-05', { test: 'alt', value: 42, unit: 'U/L' }),
  relatedRow('lab-bad', 'lab_result', '2026-03-07', { test: 'unknown', value: 1, unit: 'U/L' }),
  relatedRow('appt-rao', 'appointment', '2026-03-06', { doctor: 'Dr Rao', time: '09:30' }),
  relatedRow('appt-bad', 'appointment', '2026-03-08', { doctor: '   ' }),
  relatedRow('note-general', 'health_note', '2026-03-02', { title: 'General questions', body: 'No hub.' }),
  relatedRow('note-pcos', 'health_note', '2026-03-04', { hub: 'pcos', title: 'Cycle questions', body: 'Ask next visit.' }),
  relatedRow('note-liver', 'health_note', '2026-03-03', { hub: 'liver', title: 'Liver questions', body: 'Saved.' }),
]

const CURRENT: HistoryQuery = { text: '', kind: null, status: null, archived: false, tag: null }
const ALL: HistoryQuery = { ...CURRENT, archived: null }
const OWNER_ROUTES = [...new Set(Object.values(RELATED_HEALTH_ROUTES))]

/** Profile of a user who chose both condition hubs the related links can open. */
const HUB_CONDITIONS = { conditions: ['PCOS', 'Fatty liver'] }

function renderPage(profile: Record<string, unknown> = {}) {
  localStorage.setItem(TOKEN_KEY, 'history-views-token')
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
          <Routes>
            <Route path="/health/medical-history" element={<MedicalHistory />} />
            {OWNER_ROUTES.map((path) => (
              <Route key={path} path={path} element={<h1>{`Owner route ${path}`}</h1>} />
            ))}
          </Routes>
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

const shownText = (count: number): string => `${count} ${count === 1 ? 'entry' : 'entries'} shown`

/** The hand-checked order, the pure filter + timeline projection, and the rendered Timeline agree. */
function expectTimeline(query: HistoryQuery, expected: readonly string[]): void {
  expect(sortMedicalTimeline(filterMedicalHistory(ITEMS, query)).map((item) => item.id)).toEqual(expected)
  expect(renderedIds()).toEqual(expected)
  expect(screen.getByText(shownText(expected.length))).toBeInTheDocument()
}

const projectedCategories = (query: HistoryQuery) =>
  [...groupMedicalCategories(filterMedicalHistory(ITEMS, query))]
    .map(([kind, entries]) => [HISTORY_KIND_LABELS[kind], entries.map((entry) => entry.id)])

const renderedCategories = () =>
  [...document.querySelectorAll<HTMLElement>('section[aria-labelledby^="medical-history-category-"]')]
    .map((section) => [
      section.querySelector('h3')?.textContent,
      [...section.querySelectorAll<HTMLElement>('[data-history-id]')].map((element) => element.dataset.historyId),
    ])

/** A card or section found by its visible h3 heading. */
const sectionByHeading = (name: string): HTMLElement => {
  const section = screen.getByText(name, { selector: 'h3' }).closest('section')
  if (section === null) throw new Error(`Section ${name} is not rendered`)
  return section
}

const anchors = (root: HTMLElement): HTMLAnchorElement[] => [...root.querySelectorAll('a')]

const RELATED_HEADINGS: Readonly<Record<RelatedHealthSection, string>> = {
  labs: 'Labs',
  appointments: 'Appointments',
  notes: 'Health notes',
}

const relatedLinks = (section: RelatedHealthSection) =>
  anchors(sectionByHeading(RELATED_HEADINGS[section]))
    .map((link) => [link.firstElementChild?.textContent, link.getAttribute('href')])

const projectedLinks = (section: RelatedHealthSection) =>
  projectRelatedHealthRecords(RELATED)
    .filter((link) => link.section === section)
    .map((link) => [link.label, link.to])

const importCounts = (dialog: HTMLElement) => Object.fromEntries(
  [...within(dialog).getByLabelText('History import counts').querySelectorAll('dt')]
    .map((term) => [term.textContent ?? '', term.nextElementSibling?.textContent ?? '']),
)

const summaryName = (title: string, status: string): string =>
  `${title}. Source: User-entered information. Status: ${status}. View this entry on this page.`

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Medical History views, import, and related links', () => {
  /** Validates: Requirements 8.2, 8.3, 8.6, 8.7 */
  it('orders the mixed timeline and categories and fills both summaries exactly as the pure projections do', async () => {
    const user = userEvent.setup()
    const api = fakeApi({ history: HISTORY })
    renderPage()

    await screen.findByLabelText('Search')
    // Exact dates lead their year, then year-only entries; ties fall to newest createdAt, then id.
    expectTimeline(CURRENT, [
      'surgery-same-day', 'cond-active', 'vacc-year', 'allergy-year',
      'cond-ongoing', 'cond-resolved', 'allergy-undated', 'procedure-undated',
    ])
    expect(within(card('cond-active')).getByText('April 20, 2024')).toBeInTheDocument()
    expect(within(card('allergy-year')).getByText('2024 · Date uncertain')).toBeInTheDocument()
    expect(within(card('procedure-undated')).getByText('Date not recorded')).toBeInTheDocument()
    expect(screen.getByText(
      '2 archived entries are not shown in the summaries or categories. To review or restore them, choose Archived only in the Archive filter.',
    )).toBeInTheDocument()

    // Active Conditions: non-archived active or ongoing conditions. Allergies: every non-archived allergy.
    const summaries = historySummaries(ITEMS)
    expect(summaries.activeConditions.map((item) => item.id)).toEqual(['cond-active', 'cond-ongoing'])
    expect(summaries.allergies.map((item) => item.id)).toEqual(['allergy-year', 'allergy-undated'])
    for (const [heading, entries, names] of [
      ['Active Conditions', summaries.activeConditions, [
        summaryName('Migraine history', 'Active'),
        summaryName('Hypertension', 'Ongoing'),
      ]],
      ['Allergies', summaries.allergies, [
        summaryName('Pollen allergy', 'Unknown'),
        summaryName('Dust allergy', 'Active'),
      ]],
    ] as const) {
      const summary = sectionByHeading(heading)
      expect(within(summary).getByText('2 entries')).toBeInTheDocument()
      const links = anchors(summary)
      expect(links.map((link) => link.getAttribute('aria-label'))).toEqual(names)
      expect(links.map((link) => link.getAttribute('href'))).toEqual(
        entries.map((entry) => `#medical-history-record-${entry.id}`),
      )
      for (const [index, link] of links.entries()) {
        expect(document.getElementById(link.getAttribute('href')!.slice(1)))
          .toHaveAttribute('data-history-id', entries[index].id)
      }
    }

    await user.click(screen.getByRole('button', { name: 'Category' }))
    const currentCategories = [
      ['Condition', ['cond-active', 'cond-ongoing', 'cond-resolved']],
      ['Allergy', ['allergy-year', 'allergy-undated']],
      ['Procedure', ['procedure-undated']],
      ['Surgery', ['surgery-same-day']],
      ['Vaccination', ['vacc-year']],
    ]
    expect(projectedCategories(CURRENT)).toEqual(currentCategories)
    expect(renderedCategories()).toEqual(currentCategories)
    expect(within(sectionByHeading('Condition')).getByText('3 entries')).toBeInTheDocument()

    // Archived entries never join Categories, even when the Archive filter includes them.
    await user.selectOptions(screen.getByLabelText('Archive'), 'all')
    expect(projectedCategories(ALL)).toEqual(currentCategories)
    expect(renderedCategories()).toEqual(currentCategories)
    expect(screen.getByText(shownText(8))).toBeInTheDocument()
    await user.selectOptions(screen.getByLabelText('Archive'), 'archived')
    expect(renderedCategories()).toEqual([])
    expect(screen.getByText('Archived entries use Timeline view')).toBeInTheDocument()
    expect(api.writes()).toEqual([])
  }, UI_TEST_TIMEOUT_MS)

  /** Validates: Requirements 8.2, 8.4, 8.5 */
  it('combines case-insensitive search with kind, status, archive, and tag filters like the pure filter', async () => {
    const user = userEvent.setup()
    const api = fakeApi({ history: HISTORY })
    renderPage()

    const search = await screen.findByLabelText('Search')
    const kind = screen.getByLabelText('Kind')
    const status = screen.getByLabelText('Status')
    const archive = screen.getByLabelText('Archive')
    const tag = screen.getByLabelText('Tag')

    // Place, clinician, notes, tag, and title each match regardless of case.
    for (const [text, ids] of [
      ['LAKESIDE', ['cond-active']],
      ['rivera', ['cond-active']],
      ['pharmacy', ['vacc-year']],
      ['SEASONAL', ['allergy-year']],
      ['Allergy', ['allergy-year', 'allergy-undated']],
    ] as const) {
      await user.clear(search)
      await user.type(search, text)
      expectTimeline({ ...CURRENT, text }, ids)
    }

    // The Archive filter widens or narrows the same search and labels archived cards.
    await user.selectOptions(archive, 'all')
    expectTimeline({ ...ALL, text: 'Allergy' }, ['allergy-year', 'allergy-undated', 'allergy-archived'])
    const archivedCard = within(card('allergy-archived'))
    expect(within(archivedCard.getByLabelText('Entry classification')).getByText('Archived')).toBeInTheDocument()
    expect(archivedCard.getByRole('button', { name: 'Restore Penicillin allergy' })).toBeEnabled()
    expect(within(card('allergy-undated')).queryByText('Archived')).not.toBeInTheDocument()
    await user.selectOptions(archive, 'archived')
    expectTimeline({ ...CURRENT, archived: true, text: 'Allergy' }, ['allergy-archived'])

    // Kind, status, tag, and archive filters are conjunctive.
    await user.clear(search)
    await user.selectOptions(archive, 'all')
    await user.selectOptions(kind, 'condition')
    await user.selectOptions(status, 'active')
    expectTimeline({ ...ALL, kind: 'condition', status: 'active' }, ['cond-active', 'cond-archived'])
    await user.selectOptions(tag, 'neuro')
    expectTimeline({ ...ALL, kind: 'condition', status: 'active', tag: 'neuro' }, ['cond-active'])
    await user.selectOptions(archive, 'archived')
    expectTimeline({ ...CURRENT, archived: true, kind: 'condition', status: 'active', tag: 'neuro' }, [])
    expect(screen.getByText('No history entries match')).toBeInTheDocument()

    await user.selectOptions(kind, 'All kinds')
    await user.selectOptions(status, 'All statuses')
    await user.selectOptions(tag, 'All tags')
    expectTimeline({ ...CURRENT, archived: true }, ['cond-archived', 'allergy-archived'])

    await user.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(archive).toHaveValue('all')
    expectTimeline(ALL, [
      'surgery-same-day', 'cond-active', 'vacc-year', 'allergy-year', 'cond-archived',
      'cond-ongoing', 'cond-resolved', 'allergy-undated', 'procedure-undated', 'allergy-archived',
    ])
    expect(api.writes()).toEqual([])
  }, UI_TEST_TIMEOUT_MS)

  /** Validates: Requirements 8.11, 8.17, 8.20, 16.8 */
  it('offers profile import, reports a partial failure, and retries only the entries that remain', async () => {
    const user = userEvent.setup()
    const api = fakeApi({ history: HISTORY.slice(0, 1), related: RELATED, failingPosts: [2] })
    renderPage({
      conditions: ['  Asthma ', 'ASTHMA', 'Migraine history', 'x'.repeat(161)],
      allergies: ['Peanuts', 'Latex'],
    })
    const storedUser = localStorage.getItem(USER_KEY)

    const offer = await screen.findByRole('button', { name: 'Import from profile' })
    await user.click(offer)
    let dialog = screen.getByRole('dialog', { name: 'Import profile history' })
    expect(within(dialog).getByText('3 ready entries')).toBeInTheDocument()
    expect(within(dialog).getAllByText('Ready to import')).toHaveLength(3)
    expect(within(dialog).getByText('Already matched — no duplicate will be created')).toBeInTheDocument()
    expect(within(dialog).getByText('Duplicate profile entry — skipped')).toBeInTheDocument()
    expect(within(dialog).getByText('This profile entry is longer than 160 characters.')).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Import 3 entries' }))

    expect(await within(dialog).findByText(
      'History import paused. 1 of 3 candidates processed; 2 entries remain.',
    )).toBeInTheDocument()
    expect(within(dialog).getByRole('alert')).toHaveTextContent(MEDICAL_HISTORY_ACTION_ERRORS.import)
    expect(importCounts(dialog)).toEqual({ Created: '1', Matched: '1', Skipped: '1', Invalid: '1' })
    expect(within(dialog).getByText('Processed without creating a duplicate')).toBeInTheDocument()
    expect(within(dialog).getAllByText('Ready to import')).toHaveLength(2)
    expect(renderedIds()).toContain('created-1')

    await user.click(within(dialog).getByRole('button', { name: 'Retry remaining entries' }))

    expect(await within(dialog).findByText(
      'History import complete. Created 3, matched 1, skipped 1, invalid 1.',
    )).toBeInTheDocument()
    expect(within(dialog).getByRole('heading', { name: 'Import complete' })).toBeInTheDocument()
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument()
    expect(importCounts(dialog)).toEqual({ Created: '3', Matched: '1', Skipped: '1', Invalid: '1' })

    // The retry resumes at the failed entry; the completed Asthma entry is not sent again.
    const posts = api.writes()
    expect(posts.map((call) => `${call.method} ${call.url}`)).toEqual(
      Array(4).fill('POST /api/records/medical_history'),
    )
    expect(posts.map((call) => call.body?.clientId)).toEqual([
      historyImportClientId('condition', 'Asthma'),
      historyImportClientId('allergy', 'Peanuts'),
      historyImportClientId('allergy', 'Peanuts'),
      historyImportClientId('allergy', 'Latex'),
    ])
    // Only profile entries become history POSTs; none comes from the loaded related records.
    const imported = { status: 'unknown', archived: false, source: 'profile_import' }
    expect(posts.map((call) => call.body?.data)).toEqual([
      { ...imported, kind: 'condition', title: 'Asthma' },
      { ...imported, kind: 'allergy', title: 'Peanuts', severity: 'unknown' },
      { ...imported, kind: 'allergy', title: 'Peanuts', severity: 'unknown' },
      { ...imported, kind: 'allergy', title: 'Latex', severity: 'unknown' },
    ])

    await user.click(within(dialog).getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(offer).toHaveFocus())
    expect(renderedIds()).toEqual(['cond-active', 'created-3', 'created-2', 'created-1'])
    for (const id of ['created-1', 'created-2', 'created-3']) {
      expect(within(card(id)).getByLabelText('Source: Profile-imported information')).toBeInTheDocument()
    }

    // Reopening re-plans against saved entries, so nothing is offered twice.
    await user.click(offer)
    dialog = screen.getByRole('dialog', { name: 'Import profile history' })
    expect(within(dialog).getByText('0 ready entries')).toBeInTheDocument()
    expect(within(dialog).getAllByText('Already matched — no duplicate will be created')).toHaveLength(4)
    expect(within(dialog).getByRole('heading', { name: 'Import check' })).toBeInTheDocument()
    expect(importCounts(dialog)).toEqual({ Created: '0', Matched: '4', Skipped: '1', Invalid: '1' })
    expect(within(dialog).queryByRole('button', { name: /^Import/ })).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Done' }))

    expect(api.writes()).toHaveLength(4)
    expect(api.calls.some((call) => call.url.startsWith('/api/me'))).toBe(false)
    expect(localStorage.getItem(USER_KEY)).toBe(storedUser)
  }, UI_TEST_TIMEOUT_MS)

  /** Validates: Requirements 8.11, 8.18, 8.19, 8.20, 8.22 */
  it('sends related links to /health instead of a condition hub the user did not choose', async () => {
    fakeApi({ history: HISTORY.slice(0, 2), related: RELATED })
    renderPage({ conditions: [] })

    await waitFor(() => expect(relatedLinks('labs')).toHaveLength(1))
    await waitFor(() => expect(relatedLinks('notes').length).toBeGreaterThan(0))
    expect(relatedLinks('labs')).toEqual([['ALT lab result', '/health']])
    for (const [, href] of relatedLinks('notes')) expect(href).toBe('/health')
    expect(document.body.innerHTML).not.toContain('/health/pcos-hub')
    expect(document.body.innerHTML).not.toContain('/health/fatty-liver-hub')
    expect(screen.queryByText(/Open in (PCOS|Fatty Liver) Health/)).not.toBeInTheDocument()
    // With no profile entries, related rows never create an import offer.
    expect(screen.queryByRole('button', { name: 'Import from profile' })).not.toBeInTheDocument()
  }, UI_TEST_TIMEOUT_MS)

  it('links each related record read-only to its exact owning route and never copies one into history', async () => {
    const user = userEvent.setup()
    const api = fakeApi({ history: HISTORY.slice(0, 2), related: RELATED })
    renderPage(HUB_CONDITIONS)

    await screen.findByLabelText('Search')
    for (const section of ['labs', 'appointments', 'notes'] as const) {
      await waitFor(() => expect(relatedLinks(section)).toEqual(projectedLinks(section)))
    }
    expect(relatedLinks('labs')).toEqual([['ALT lab result', '/health/fatty-liver-hub']])
    expect(relatedLinks('appointments')).toEqual([['Appointment with Dr Rao', '/life/appointments']])
    expect(relatedLinks('notes')).toEqual([
      ['Cycle questions', '/health/pcos-hub'],
      ['Liver questions', '/health/fatty-liver-hub'],
      ['General questions', '/health'],
    ])
    expect(anchors(sectionByHeading('Health notes')).map((link) => link.getAttribute('aria-label'))).toEqual([
      'Cycle questions, Mar 4, 2026. Open in PCOS Health.',
      'Liver questions, Mar 3, 2026. Open in Fatty Liver Health.',
      'General questions, Mar 2, 2026. Open in Health.',
    ])

    // The related area holds links only, and related rows never enter History views or summaries.
    const relatedArea = screen.getByText('Related health records', { selector: 'h2' }).closest('section')!
    expect(within(relatedArea).queryAllByRole('button')).toEqual([])
    expect(within(relatedArea).queryAllByRole('textbox')).toEqual([])
    expect(renderedIds()).toEqual(['cond-active', 'allergy-year'])
    // The chosen condition names are importable profile entries, so the offer is shown; related rows add none.
    expect(screen.getByRole('button', { name: 'Import from profile' })).toBeInTheDocument()
    await user.type(screen.getByLabelText('Search'), 'questions')
    expect(renderedIds()).toEqual([])
    expect(screen.getByText(shownText(0))).toBeInTheDocument()
    expect(relatedLinks('notes')).toHaveLength(3)

    const appointment = anchors(sectionByHeading('Appointments'))[0]
    expect(appointment).toHaveAttribute('aria-label', 'Appointment with Dr Rao, Mar 6, 2026. Open in Appointments.')
    await user.click(appointment)
    expect(await screen.findByText('Owner route /life/appointments')).toBeInTheDocument()

    expect(api.writes()).toEqual([])
    expect(api.store.filter((row) => row.type === 'medical_history').map((row) => row.id))
      .toEqual(['cond-active', 'allergy-year'])
  }, UI_TEST_TIMEOUT_MS)

  /** Validates: Requirements 8.18, 8.19 */
  it('keeps history usable while related sections fail, and retries each failed section on its own', async () => {
    const user = userEvent.setup()
    const api = fakeApi({
      history: HISTORY.slice(0, 2),
      related: RELATED,
      listFailures: { lab_result: 1, health_note: 1 },
    })
    renderPage(HUB_CONDITIONS)

    await screen.findByLabelText('Search')
    const labs = sectionByHeading('Labs')
    const notes = sectionByHeading('Health notes')
    expect(await within(labs).findByText(RELATED_HISTORY_LOAD_ERRORS.labs)).toBeInTheDocument()
    expect(await within(notes).findByText(RELATED_HISTORY_LOAD_ERRORS.notes)).toBeInTheDocument()
    await waitFor(() => expect(relatedLinks('appointments')).toEqual(projectedLinks('appointments')))
    expect(within(sectionByHeading('Appointments')).queryAllByRole('button')).toEqual([])
    expect(relatedLinks('labs')).toEqual([])
    expect(relatedLinks('notes')).toEqual([])

    // History entries, summaries, and actions stay available; no page-level or private error shows.
    expect(renderedIds()).toEqual(['cond-active', 'allergy-year'])
    expect(anchors(sectionByHeading('Active Conditions'))).toHaveLength(1)
    expect(screen.queryByText(MEDICAL_HISTORY_LOAD_ERROR)).not.toBeInTheDocument()
    expect(screen.queryByText(/private server detail/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add history item' })).toBeEnabled()

    await user.click(within(labs).getByRole('button', { name: 'Retry labs' }))
    await waitFor(() => expect(relatedLinks('labs')).toEqual(projectedLinks('labs')))
    expect(within(labs).queryByText(RELATED_HISTORY_LOAD_ERRORS.labs)).not.toBeInTheDocument()
    expect(within(notes).getByText(RELATED_HISTORY_LOAD_ERRORS.notes)).toBeInTheDocument()
    expect(api.lists()).toEqual({ medical_history: 1, lab_result: 2, appointment: 1, health_note: 1 })

    await user.click(within(notes).getByRole('button', { name: 'Retry health notes' }))
    await waitFor(() => expect(relatedLinks('notes')).toEqual(projectedLinks('notes')))
    expect(within(notes).queryByText(RELATED_HISTORY_LOAD_ERRORS.notes)).not.toBeInTheDocument()
    expect(api.lists()).toEqual({ medical_history: 1, lab_result: 2, appointment: 1, health_note: 2 })
    expect(renderedIds()).toEqual(['cond-active', 'allergy-year'])
    expect(api.writes()).toEqual([])
  }, UI_TEST_TIMEOUT_MS)
})
