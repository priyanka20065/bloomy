import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as medicineHistoryModule from '../components/medicines/MedicineHistory'
import * as medicineDeleteModule from '../components/medicines/MedicineDeleteDialog'
import * as medicinesCardModule from '../components/home/MedicinesCard'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import * as useMedicinesModule from '../lib/hooks/useMedicines'
import * as medicinesModule from '../lib/medicines'
import {
  MEDICAL_SAFETY_NOTICE,
  MEDICINE_SAVE_REMINDER,
  SCHEDULE_STORAGE_NOTICE,
} from '../lib/medicines'
import type { RecordView } from '../lib/records'
import * as medicinesPageModule from '../pages/Medicines'
import { Medicines } from '../pages/Medicines'

type StoredRow = RecordView<Record<string, unknown>>
interface ApiCall { method: string; path: string; body: Record<string, unknown> | null }

interface FakeOptions {
  medicines?: StoredRow[]
  legacy?: StoredRow[]
  /** 1-based medicine POST attempts that fail before anything is stored. */
  failMedicinePosts?: number[]
  holdMedicineList?: boolean
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const requestUrl = (input: RequestInfo | URL): string => {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

/** In-memory Record and Profile API with clientId idempotency for medicine and medicine_log. */
function fakeApi(options: FakeOptions = {}) {
  const stores: Record<string, StoredRow[]> = {
    medicine: structuredClone(options.medicines ?? []),
    medicine_log: [],
    med_log: structuredClone(options.legacy ?? []),
  }
  const calls: ApiCall[] = []
  const failures = new Set(options.failMedicinePosts ?? [])
  let medicinePosts = 0
  let sequence = 0
  let release = () => {}
  const held = options.holdMedicineList
    ? new Promise<void>((resolve) => { release = () => resolve() })
    : Promise.resolve()

  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(requestUrl(input), 'https://bloomly.test')
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : null
    calls.push({ method, path: url.pathname, body })
    if (url.pathname === '/api/me/profile' && method === 'PATCH') {
      // The real endpoint answers with the whole user; AuthProvider stores that response as-is.
      const user = JSON.parse(localStorage.getItem(USER_KEY) ?? '{}') as { profile?: Record<string, unknown> }
      return json({ ...user, profile: { ...user.profile, ...body } })
    }
    const type = /^\/api\/records\/(medicine_log|medicine|med_log)$/.exec(url.pathname)?.[1]
    if (type === undefined) return json({ error: 'Unexpected request' }, 404)

    if (method === 'GET') {
      if (type === 'medicine') await held
      return json(structuredClone(stores[type]))
    }
    if (method !== 'POST' || !body || type === 'med_log') return json({ error: 'Unexpected method' }, 405)
    if (type === 'medicine') {
      medicinePosts += 1
      if (failures.has(medicinePosts)) return json({ error: 'private server detail' }, 503)
    }
    const existing = stores[type].find((row) => row.clientId === body.clientId)
    if (existing) return json(structuredClone(existing))
    sequence += 1
    const row: StoredRow = {
      id: `123e4567-e89b-12d3-a456-${String(426614179000 + sequence)}`,
      type,
      clientId: String(body.clientId),
      date: typeof body.date === 'string' ? body.date : null,
      data: structuredClone(body.data) as Record<string, unknown>,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    }
    stores[type].push(row)
    return json(structuredClone(row))
  }))

  const medicinePostBodies = () =>
    calls.filter((call) => call.method === 'POST' && call.path === '/api/records/medicine')
  return { calls, stores, medicinePostBodies, release: () => release() }
}

const medicineRow = (id: string, data: Record<string, unknown>): StoredRow => ({
  id,
  type: 'medicine',
  clientId: `medicine-${id}`,
  date: null,
  data: { kind: 'medicine', status: 'active', scheduleMode: 'as_needed', ...data },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

function renderPage(profile: Record<string, unknown> = {}) {
  localStorage.setItem(TOKEN_KEY, 'medicines-import-ui-token')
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

async function openWizard(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Import from profile' }))
  return screen.findByRole('dialog', { name: 'Import profile medicines' })
}

async function choose(
  user: ReturnType<typeof userEvent.setup>,
  dialog: HTMLElement,
  name: string,
  kind: 'Medicine' | 'Supplement',
  mode: 'Scheduled routine' | 'As needed',
) {
  await user.click(within(within(dialog).getByRole('group', { name: `Kind (required) for ${name}` }))
    .getByRole('radio', { name: kind }))
  await user.click(within(within(dialog).getByRole('group', { name: `Schedule (required) for ${name}` }))
    .getByRole('radio', { name: mode }))
}

const shownCounts = (dialog: HTMLElement): Record<string, number> => {
  const list = within(dialog).getByLabelText('Medicine import counts')
  return Object.fromEntries(Array.from(list.querySelectorAll('dt')).map((term) =>
    [term.textContent ?? '', Number(term.nextElementSibling?.textContent)]))
}

/** Generated copy must not instruct doses, diagnose, describe interactions or treatment, or judge logging. */
const DENY_LIST: ReadonlyArray<readonly [string, RegExp]> = [
  ['dose instruction', /\btake \d+\s*(mg|mcg|ml|g|tablets?|pills?|capsules?|drops?)\b/i],
  ['dose amount', /\b\d+(\.\d+)?\s?(mg|mcg|ml)\b/i],
  ['dosage', /\bdos(age|ing)\b/i],
  // Allowance: the approved MEDICAL_SAFETY_NOTICE states "It does not prescribe or diagnose."
  ['diagnosis', /(?<!does not prescribe or )\bdiagnos/i],
  ['interaction', /\binteract(s|ions?)? with\b/i],
  ['treatment', /\btreat(ment|s|ing)? (for|your)\b/i],
  ['adherence interpretation', /\b(non-?compliant|failed to take|you missed|bad adherence|poor adherence|forgot to take)\b/i],
]
const PUNITIVE = /\b(missed|non-?compliant|compliance|failed to take|forgot|bad|poor|lazy|shame)\b/i

const violations = (text: string): string[] =>
  DENY_LIST.filter(([, pattern]) => pattern.test(text)).map(([label]) => label)

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

/** Validates: Requirements 3.10, 3.11, 5.14, 5.15, 5.16, 6.3, 6.6, 6.7, 6.8, 6.14, 13.1-13.5, 13.7, 13.12, 18.6 */
describe('Medicines page profile import', () => {
  it('offers import only after the medicine list loads and only for unsaved legacy profile names', async () => {
    const empty = fakeApi()
    const first = renderPage({ medicines: [] })
    expect(await screen.findByRole('heading', { name: 'No medicines yet' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Import from profile' })).not.toBeInTheDocument()
    expect(empty.medicinePostBodies()).toHaveLength(0)
    first.unmount()

    fakeApi({ medicines: [medicineRow('123e4567-e89b-12d3-a456-426614174101', { name: 'Zinc' })] })
    const second = renderPage({ medicines: ['  ZINC '] })
    expect(await screen.findByRole('region', { name: 'Active' })).toHaveTextContent('Zinc')
    expect(screen.queryByRole('button', { name: 'Import from profile' })).not.toBeInTheDocument()
    second.unmount()

    const held = fakeApi({ holdMedicineList: true })
    renderPage({ medicines: ['Vitamin D'] })
    expect(screen.getByRole('status', { name: 'Loading your medicines' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Import from profile' })).not.toBeInTheDocument()
    held.release()
    expect(await screen.findByRole('button', { name: 'Import from profile' })).toBeEnabled()
  })

  it('collapses whitespace and case duplicates into one candidate per normalized name', async () => {
    const user = userEvent.setup()
    fakeApi()
    renderPage({ medicines: ['Vitamin D', '  vitamin   d ', 'VITAMIN D', 'Iron ', ' iron'] })

    const dialog = await openWizard(user)
    const candidates = within(dialog).getByRole('list', { name: 'New medicine names' })
    expect(within(candidates).getAllByRole('listitem')).toHaveLength(2)
    expect(within(candidates).getByText('Vitamin D')).toBeInTheDocument()
    expect(within(candidates).getByText('Iron')).toBeInTheDocument()
    expect(within(candidates).getByText('Normalized match name: vitamin d')).toBeInTheDocument()
    expect(within(candidates).getByText('Normalized match name: iron')).toBeInTheDocument()
    const repeated = within(dialog).getByRole('list', { name: 'Repeated profile names' })
    expect(within(repeated).getAllByRole('listitem')).toHaveLength(3)
    expect(within(dialog).getByText('2 selected names of 2')).toBeInTheDocument()
  })

  it('requires kind, schedule mode, and scheduled times, and posts only the chosen values', async () => {
    const user = userEvent.setup()
    const api = fakeApi()
    renderPage({ medicines: ['Vitamin D', 'Iron'] })

    const dialog = await openWizard(user)
    await user.click(within(dialog).getByRole('button', { name: 'Import 2 medicines' }))
    expect(within(dialog).getAllByText('Choose medicine or supplement.')).toHaveLength(2)
    expect(within(dialog).getAllByText('Choose scheduled routine or as needed.')).toHaveLength(2)
    expect(api.medicinePostBodies()).toHaveLength(0)

    await choose(user, dialog, 'Vitamin D', 'Medicine', 'Scheduled routine')
    await choose(user, dialog, 'Iron', 'Supplement', 'As needed')
    await user.click(within(dialog).getByRole('button', { name: 'Import 2 medicines' }))
    expect(within(dialog).getByText('Add at least one routine time.')).toBeInTheDocument()
    expect(api.medicinePostBodies()).toHaveLength(0)

    fireEvent.change(within(dialog).getByLabelText('Routine time 1 for Vitamin D'), { target: { value: '08:00' } })
    await user.click(within(dialog).getByRole('button', { name: 'Import 2 medicines' }))
    await within(dialog).findByText(/^Medicine import complete\./)

    const bodies = api.medicinePostBodies().map((call) => call.body as Record<string, unknown>)
    expect(bodies).toHaveLength(2)
    expect(bodies[0].date ?? null).toBeNull()
    expect(bodies[0].data).toEqual({
      name: 'Vitamin D', kind: 'medicine', scheduleMode: 'scheduled', times: ['08:00'], status: 'active',
    })
    expect(bodies[1].data).toEqual({ name: 'Iron', kind: 'supplement', scheduleMode: 'as_needed', status: 'active' })
  })

  it('retries only the remaining entries after a partial failure, shows final counts, and never duplicates', async () => {
    const user = userEvent.setup()
    // Profile parsing already drops blank strings, so an over-long name is the invalid entry here.
    const tooLong = 'L'.repeat(medicinesModule.MEDICINE_LIMITS.name + 1)
    const profile = { medicines: ['Vitamin D', 'vitamin d', 'Iron', tooLong, 'Zinc'] }
    const api = fakeApi({
      medicines: [medicineRow('123e4567-e89b-12d3-a456-426614174201', { name: 'Zinc' })],
      failMedicinePosts: [2],
    })
    const view = renderPage(profile)

    const dialog = await openWizard(user)
    expect(within(dialog).getByText('Already saved — no duplicate will be created')).toBeInTheDocument()
    expect(within(dialog).getByText(
      `This profile entry is longer than ${medicinesModule.MEDICINE_LIMITS.name} characters.`,
    )).toBeInTheDocument()
    await choose(user, dialog, 'Vitamin D', 'Supplement', 'As needed')
    await choose(user, dialog, 'Iron', 'Supplement', 'As needed')
    await user.click(within(dialog).getByRole('button', { name: 'Import 2 medicines' }))

    const retry = await within(dialog).findByRole('button', { name: 'Retry remaining entries' })
    expect(within(dialog).getByRole('alert')).toHaveTextContent(useMedicinesModule.MEDICINE_IMPORT_ERRORS.failed)
    expect(within(dialog).getByText('Not imported yet — retry will continue')).toBeInTheDocument()
    expect(api.stores.medicine.map((row) => row.data.name)).toEqual(['Zinc', 'Vitamin D'])

    await user.click(retry)
    await within(dialog).findByText(
      'Medicine import complete. Created 2, matched 1, skipped 1, not imported 1.')
    expect(shownCounts(dialog)).toEqual({ Created: 2, Matched: 1, Skipped: 1, 'Not imported': 1 })
    expect(api.medicinePostBodies().map((call) => (call.body?.data as { name: string }).name))
      .toEqual(['Vitamin D', 'Iron', 'Iron'])
    expect(violations(dialog.textContent ?? '')).toEqual([])
    expect(dialog.textContent).not.toMatch(PUNITIVE)

    await user.click(within(dialog).getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.queryByRole('button', { name: 'Import from profile' })).not.toBeInTheDocument()

    // A fresh visit with the same profile names finds them saved and offers nothing new.
    view.unmount()
    renderPage(profile)
    expect(await screen.findByRole('region', { name: 'Active' })).toHaveTextContent('Iron')
    expect(screen.queryByRole('button', { name: 'Import from profile' })).not.toBeInTheDocument()
    expect(api.medicinePostBodies()).toHaveLength(3)
    expect(api.stores.medicine).toHaveLength(3)
  })

  it('leaves the legacy profile medicines field and legacy med_log rows unchanged while converting', async () => {
    const user = userEvent.setup()
    const legacy: StoredRow = {
      id: '123e4567-e89b-12d3-a456-426614174301',
      type: 'med_log',
      clientId: null,
      date: '2025-06-01',
      data: { name: 'Vitamin D', time: '08:00', status: 'taken' },
      createdAt: '2025-06-01T08:05:00.000Z',
      updatedAt: '2025-06-01T08:05:00.000Z',
    }
    const api = fakeApi({ legacy: [legacy] })
    renderPage({ medicines: ['Vitamin D'] })

    const dialog = await openWizard(user)
    await choose(user, dialog, 'Vitamin D', 'Supplement', 'As needed')
    await user.click(within(dialog).getByRole('checkbox', { name: 'Also convert earlier checkmarks for Vitamin D' }))
    await user.click(within(dialog).getByRole('button', { name: 'Import 1 medicine' }))
    await within(dialog).findByText(/^Medicine import complete\./)
    expect(within(dialog).getByText('Earlier checkmarks converted to medicine logs: 1')).toBeInTheDocument()

    expect(api.calls.filter((call) => call.path === '/api/records/med_log' && call.method !== 'GET')).toEqual([])
    expect(api.calls.filter((call) => call.method === 'DELETE' || call.method === 'PUT')).toEqual([])
    const patches = api.calls.filter((call) => call.method === 'PATCH')
    for (const patch of patches) expect(patch.body).not.toHaveProperty('medicines')
    expect(api.stores.med_log).toEqual([legacy])
    const stored = JSON.parse(localStorage.getItem(USER_KEY) ?? '{}') as { profile?: { medicines?: unknown } }
    expect(stored.profile?.medicines).toEqual(['Vitamin D'])
  })

  it('shows the approved safety notice, save reminder, and storage-only notice without punitive copy', async () => {
    const user = userEvent.setup()
    fakeApi()
    renderPage({ medicines: ['Vitamin D'] })

    expect(await screen.findByText(MEDICAL_SAFETY_NOTICE)).toBeInTheDocument()
    expect(screen.getByText(SCHEDULE_STORAGE_NOTICE)).toBeInTheDocument()
    const dialog = await openWizard(user)
    expect(within(dialog).getByRole('heading', { name: 'Your profile stays unchanged' })).toBeInTheDocument()
    expect(dialog.textContent).toContain(MEDICINE_SAVE_REMINDER)

    await choose(user, dialog, 'Vitamin D', 'Medicine', 'Scheduled routine')
    const timesGroup = within(dialog).getByRole('group', { name: 'Stored routine times (required) for Vitamin D' })
    expect(timesGroup.textContent).toContain(SCHEDULE_STORAGE_NOTICE)
    expect(timesGroup.textContent).toContain(MEDICINE_SAVE_REMINDER)
    expect(document.body.textContent).not.toMatch(PUNITIVE)
    expect(violations(document.body.textContent ?? '')).toEqual([])
  })

  it('keeps every generated medicine string inside the static deny list', () => {
    // The allowance in DENY_LIST exists only for this approved sentence.
    expect(MEDICAL_SAFETY_NOTICE).toMatch(/does not prescribe or diagnose/)

    const copy: string[] = []
    const collect = (value: unknown, depth = 0): void => {
      if (typeof value === 'string') {
        if (/\s/.test(value)) copy.push(value)
      } else if (value !== null && typeof value === 'object' && depth < 4) {
        for (const entry of Object.values(value)) collect(entry, depth + 1)
      }
    }
    for (const module of [
      medicinesModule, useMedicinesModule, medicinesPageModule,
      medicineHistoryModule, medicineDeleteModule, medicinesCardModule,
    ]) collect(module)
    expect(copy.length).toBeGreaterThan(10)
    expect(copy.filter((text) => violations(text).length > 0)).toEqual([])

    const sources = {
      ...import.meta.glob<string>(
        ['../components/medicines/*.tsx', '!../components/medicines/*.test.tsx'],
        { query: '?raw', import: 'default', eager: true },
      ),
      ...import.meta.glob<string>(
        ['../pages/Medicines.tsx', '../components/home/MedicinesCard.tsx'],
        { query: '?raw', import: 'default', eager: true },
      ),
    }
    expect(Object.keys(sources)).toContain('../components/medicines/MedicineImportWizard.tsx')
    expect(Object.keys(sources)).toContain('../pages/Medicines.tsx')
    // Comments describe excluded features (for example "no dosage control"); only shipped code is checked.
    const withoutComments = (source: string) =>
      source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
    const found = Object.entries(sources).flatMap(([file, source]) =>
      violations(withoutComments(source)).map((label) => `${file}: ${label}`))
    expect(found).toEqual([])
  })
})
