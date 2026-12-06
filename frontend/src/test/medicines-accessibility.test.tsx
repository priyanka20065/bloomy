/**
 * Medicines accessibility and responsive behavior (task 7.13), rendered through `pages/Medicines.tsx`
 * against an in-memory Record API. The other medicines-ui-* files cover page behavior; this file checks
 * the cross-cutting accessibility rules. jsdom has no layout engine, so layout checks read classes.
 */
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import twConfig from '../../tailwind.config.js?raw'
import { OCCURRENCE_ROW_MESSAGES } from '../components/medicines/OccurrenceRow'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { MEDICINE_LOGS_LOAD_ERROR } from '../lib/hooks/useMedicines'
import { scheduledClientId, type HHMM, type ISODate } from '../lib/medicines'
import type { RecordView } from '../lib/records'
import { Medicines } from '../pages/Medicines'
import { mockMatchMedia, type ControlledMediaQueryList } from './media'

type Row = RecordView<Record<string, unknown>>
type Body = { clientId?: string; date?: string | null; data: Record<string, unknown> }

const NOW = new Date(2026, 2, 12, 12, 0, 0, 0)
const TODAY = '2026-03-12'
const MED_TAKEN = '123e4567-e89b-12d3-a456-426614174001'
const MED_SKIPPED = '123e4567-e89b-12d3-a456-426614174002'
const MED_OPEN = '123e4567-e89b-12d3-a456-426614174003'
const MED_ARCHIVED = '123e4567-e89b-12d3-a456-426614174004'
const MED_PRN = '123e4567-e89b-12d3-a456-426614174005'

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const medicineRow = (id: string, data: Record<string, unknown>): Row => ({
  id,
  type: 'medicine',
  clientId: `medicine-${id}`,
  date: null,
  data: { kind: 'medicine', status: 'active', scheduleMode: 'scheduled', times: ['08:00'], ...data },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

const logRow = (n: number, medicineId: string, status: 'taken' | 'skipped'): Row => ({
  id: `223e4567-e89b-12d3-a456-42661417400${n}`,
  type: 'medicine_log',
  clientId: scheduledClientId(medicineId, TODAY as ISODate, '08:00' as HHMM),
  date: TODAY,
  data: { medicineId, scheduledTime: '08:00', status, loggedAt: new Date(2026, 2, 12, 8, 30).toISOString() },
  createdAt: '2026-03-12T08:30:00.000Z',
  updatedAt: '2026-03-12T08:30:00.000Z',
})

const MEDICINES: Row[] = [
  medicineRow(MED_TAKEN, { name: 'Iron' }),
  medicineRow(MED_SKIPPED, { name: 'Zinc', kind: 'supplement' }),
  medicineRow(MED_OPEN, { name: 'Magnesium' }),
  medicineRow(MED_ARCHIVED, { name: 'Old routine', status: 'archived' }),
  medicineRow(MED_PRN, { name: 'Allergy relief', scheduleMode: 'as_needed', times: undefined }),
]
const LOGS: Row[] = [logRow(1, MED_TAKEN, 'taken'), logRow(2, MED_SKIPPED, 'skipped')]

interface FakeOptions { medicines?: Row[]; logs?: Row[]; hold?: boolean; logFailures?: number }

/** In-memory Record API for medicines and logs (copied from medicines-ui-crud.test.tsx, plus log list failures). */
function fakeApi(options: FakeOptions = {}) {
  let medicines = structuredClone(options.medicines ?? [])
  let logs = structuredClone(options.logs ?? [])
  let { logFailures = 0 } = options
  let release = () => {}
  const held = options.hold ? new Promise<void>((resolve) => { release = resolve }) : Promise.resolve()
  let sequence = 0

  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'https://bloomly.test')
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Body : null
    if (url.pathname === '/api/me/profile' && method === 'PATCH') return json({ ...body })
    if (method === 'GET' && url.pathname === '/api/records/medicine') {
      await held
      return json(medicines)
    }
    if (method === 'GET' && url.pathname === '/api/records/medicine_log') {
      if (logFailures > 0) {
        logFailures -= 1
        return json({ error: 'private server detail' }, 503)
      }
      return json(logs)
    }
    if (method === 'GET') return json([])
    if (method === 'POST' && url.pathname === '/api/records/medicine_log' && body) {
      sequence += 1
      const row: Row = { ...logRow(sequence + 5, String(body.data.medicineId), 'taken'), clientId: String(body.clientId), date: body.date ?? null, data: body.data }
      logs = [...logs, row]
      return json(row)
    }
    const byId = /^\/api\/records\/medicine\/([\w-]+)$/.exec(url.pathname)
    if (byId && method === 'PUT' && body) {
      const current = medicines.find((row) => row.id === byId[1])
      if (!current) return json({ error: 'missing' }, 404)
      const saved: Row = { ...current, date: body.date ?? null, data: body.data }
      medicines = medicines.map((row) => (row.id === saved.id ? saved : row))
      return json(saved)
    }
    return json({ error: 'Unexpected request' }, 404)
  }))
  return { release: () => release() }
}

function renderPage() {
  localStorage.setItem(TOKEN_KEY, 'medicines-a11y-token')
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
  for (let i = 0; i < 120 && document.activeElement !== target; i += 1) {
    await user.keyboard(backwards ? '{Shift>}{Tab}{/Shift}' : '{Tab}')
  }
  expect(target).toHaveFocus()
}

/** Waits until the populated page, with its Today rows, is in the DOM. */
async function loadedPage(): Promise<HTMLElement> {
  const today = await screen.findByRole('region', { name: 'Today' })
  await within(today).findByRole('listitem', { name: 'Iron' })
  return screen.getByRole('heading', { level: 2, name: 'Medicines' }).closest('header')!.parentElement!
}

const tokens = (element: Element): string[] => (element.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)
const describeElement = (element: Element): string => element.outerHTML.slice(0, 160)
const ancestorHas = (element: Element, predicate: (token: string) => boolean): boolean => {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (tokens(parent).some(predicate)) return true
  }
  return false
}

const isMotion = (token: string): boolean =>
  !token.includes(':') &&
  ((token.startsWith('animate-') && token !== 'animate-none') ||
    (token.startsWith('transition') && token !== 'transition-none'))

/** Tailwind `[&_tag]:` variant prefix, built by concatenation so the Tailwind content scanner never sees a broken class candidate. */
const descendantVariant = (tag: string): string => '[&_' + tag + ']:'

/** Animated elements with no `motion-reduce:` class of their own or from an ancestor's descendant variant. */
function unguardedMotion(root: Element): string[] {
  return [...root.querySelectorAll('*')]
    .filter((element) => tokens(element).some(isMotion))
    .filter((element) => {
      const tag = element.tagName.toLowerCase()
      return !tokens(element).some((token) => token.startsWith('motion-reduce:')) &&
        !ancestorHas(element, (token) => token.startsWith(`motion-reduce:${descendantVariant(tag)}`))
    })
    .map(describeElement)
}

/** Unprefixed height classes that guarantee a target of at least 44 px. */
const TARGET = /^(?:min-)?h-(?:11|12|14|16|\[(?:4[4-9]|[5-9]\d)px\])$/

/** Controls without a 44 px class on themselves, their wrapping label, or an ancestor's descendant variant such as `[&_button]:min-h-11`. */
function smallTargets(root: Element): string[] {
  return [...root.querySelectorAll('button, a[href], select, textarea, input:not([type="hidden"])')]
    .filter((element) => {
      const tag = element.tagName.toLowerCase()
      const label = element.closest('label')
      return !tokens(element).some((token) => TARGET.test(token)) &&
        !(label !== null && tokens(label).some((token) => TARGET.test(token))) &&
        !ancestorHas(element, (token) => token === `${descendantVariant(tag)}min-h-11`)
    })
    .map(describeElement)
}

/** Unprefixed widths, or inline pixel widths, wider than `viewport`, which would force horizontal scrolling. */
function wideElements(root: Element, viewport: number): string[] {
  return [...root.querySelectorAll('*')]
    .filter((element) => {
      const style = (element as HTMLElement).style
      const inline = [style.width, style.minWidth].some((value) => /^\d+px$/.test(value) && parseInt(value, 10) > viewport)
      return inline || tokens(element).some((token) => {
        if (['w-screen', 'w-max', 'min-w-max'].includes(token)) return true
        const px = /^(?:min-)?w-\[(\d+)px\]$/.exec(token)
        if (px) return Number(px[1]) > viewport
        const scale = /^(?:min-)?w-(\d+)$/.exec(token)
        return scale !== null && Number(scale[1]) * 4 > viewport
      })
    })
    .map(describeElement)
}

const VIEWPORTS = [320, 375, 768, 1024, 1920]
const initialWidth = window.innerWidth

function setViewportWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width })
  act(() => { window.dispatchEvent(new Event('resize')) })
}

/** Color tokens read from tailwind.config.js, so the check follows the real palette. */
const TOKENS: Record<string, string> = Object.fromEntries(
  Array.from(twConfig.matchAll(/['"]?([a-z][\w-]*)['"]?\s*:\s*'(#[0-9a-fA-F]{6})'/g), (m) => [m[1], m[2]]),
)

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** [text token, background token, where the Medicines page uses it]. */
const PAIRS: Array<[string, string, string]> = [
  ['on-surface', 'surface', 'page heading'],
  ['on-surface-variant', 'surface', 'page introduction'],
  ['on-primary-fixed-variant', 'primary-fixed', 'About this organizer notice'],
  ['on-surface', 'surface-container-lowest', 'section headings, editor labels, dialog title'],
  ['on-surface-variant', 'surface-container-lowest', 'section descriptions, hints, (required) marks'],
  ['secondary', 'surface-container-lowest', 'Mark skipped, Edit log, Undo, ghost buttons'],
  ['error', 'surface-container-lowest', 'editor field errors'],
  ['on-surface', 'surface-container-low', 'occurrence and medicine names'],
  ['on-surface-variant', 'surface-container-low', 'kind, day, routine time, Archived text, safety section'],
  ['on-primary', 'primary', 'Mark taken, Save log'],
  ['on-primary-container', 'primary-container', 'Add medicine, Save medicine'],
  ['on-tertiary', 'tertiary', 'as-needed log button'],
  ['on-tertiary-fixed-variant', 'tertiary-fixed', 'Taken chip'],
  ['on-secondary-fixed-variant', 'secondary-fixed', 'Skipped chip'],
  ['on-surface-variant', 'surface-container-high', 'Not logged chip'],
  ['on-error-container', 'error-container', 'load, log, and action errors'],
  ['on-surface', 'blush', 'selected schedule option'],
  ['on-tertiary-fixed', 'tertiary-fixed', 'import notice'],
]

let media: ControlledMediaQueryList | null = null

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})

afterEach(() => {
  media?.restore()
  media = null
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: initialWidth })
  vi.useRealTimers()
  vi.unstubAllGlobals()
  localStorage.clear()
})

/** Validates: Requirements 15.1, 15.5, 15.6, 15.7, 15.8, 15.9, 15.10, 15.11, 15.12, 15.13, 15.14, 15.15, 15.16, 15.17, 18.11 */
describe('Medicines accessibility', () => {
  it('labels editor fields, marks required ones, and links each validation error to its control', async () => {
    const user = userEvent.setup()
    fakeApi({ medicines: MEDICINES, logs: LOGS })
    renderPage()
    await loadedPage()

    await user.click(screen.getByRole('button', { name: 'Add medicine' }))
    const dialog = screen.getByRole('dialog', { name: 'Add medicine' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(dialog).toHaveAccessibleDescription(/Required fields are marked\./)
    const name = within(dialog).getByRole('textbox', { name: /^Name\s*\(required\)$/ })
    const time = within(dialog).getByLabelText('Routine time 1')
    for (const control of [
      name,
      within(dialog).getByRole('combobox', { name: /^Kind\s*\(required\)$/ }),
      within(dialog).getByRole('combobox', { name: /^Status\s*\(required\)$/ }),
      time,
    ]) {
      expect(control).toBeRequired()
      expect(control).not.toHaveAttribute('aria-invalid')
    }
    for (const label of ['Start date', 'End date', 'Prescribing clinician', 'Reason', 'Note']) {
      const field = within(dialog).getByLabelText(label)
      expect(field, label).not.toBeRequired()
      expect(field, label).toHaveAccessibleDescription(/\S/)
    }
    expect(within(dialog).getByLabelText('End date')).toHaveAccessibleDescription(/On or after the start date\./)

    await user.click(within(dialog).getByRole('button', { name: 'Save medicine' }))
    await waitFor(() => expect(name).toHaveFocus())
    const nameError = within(dialog).getByText('Enter a name.')
    expect(name).toHaveAttribute('aria-invalid', 'true')
    expect(name.getAttribute('aria-describedby')?.split(' ')).toContain(nameError.id)
    expect(name).toHaveAccessibleDescription('Enter a name.')
    const timeError = within(dialog).getByText('Add at least one routine time.')
    expect(time).toHaveAttribute('aria-invalid', 'true')
    expect(time.getAttribute('aria-describedby')?.split(' ')).toContain(timeError.id)
  })

  it('opens Add with the keyboard, keeps Tab inside the dialog, and returns focus to Add on Escape', async () => {
    const user = userEvent.setup()
    fakeApi({ medicines: MEDICINES, logs: LOGS })
    renderPage()
    await loadedPage()

    const add = screen.getByRole('button', { name: 'Add medicine' })
    await tabTo(user, add)
    await user.keyboard('{Enter}')
    const dialog = await screen.findByRole('dialog', { name: 'Add medicine' })
    await waitFor(() => expect(within(dialog).getByRole('textbox', { name: /Name/ })).toHaveFocus())

    for (let i = 0; i < 30; i += 1) {
      await user.tab()
      expect(dialog.contains(document.activeElement), `Tab ${i + 1}`).toBe(true)
    }
    const close = within(dialog).getByRole('button', { name: 'Close dialog' })
    const save = within(dialog).getByRole('button', { name: 'Save medicine' })
    save.focus()
    await user.tab()
    expect(close).toHaveFocus()
    await user.tab({ shift: true })
    expect(save).toHaveFocus()

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await waitFor(() => expect(add).toHaveFocus())
  })

  it('announces saves and quiet log errors through polite status regions, never assertively', async () => {
    const user = userEvent.setup()
    fakeApi({ medicines: MEDICINES, logs: LOGS })
    const { unmount } = renderPage()
    const page = await loadedPage()

    expect(document.querySelector('[aria-live="assertive"]')).toBeNull()
    const outcome = page.querySelector<HTMLElement>(':scope > p.sr-only[role="status"]')!
    expect(outcome).toHaveAttribute('aria-live', 'polite')
    expect(outcome).toHaveAttribute('aria-atomic', 'true')
    expect(outcome.textContent).toBe('')

    const row = within(screen.getByRole('region', { name: 'Today' })).getByRole('listitem', { name: 'Magnesium' })
    await user.click(within(row).getByRole('button', { name: /^Mark taken/ }))
    const rowStatus = within(row).getByRole('status')
    expect(rowStatus).toHaveAttribute('aria-live', 'polite')
    await waitFor(() => expect(rowStatus).toHaveTextContent(OCCURRENCE_ROW_MESSAGES.taken))

    await user.click(screen.getByRole('button', { name: 'Archive Zinc' }))
    await waitFor(() => expect(outcome).toHaveTextContent('Medicine archived.'))
    unmount()

    // A failed log list is a quiet error: shown as text and announced politely, without role="alert".
    fakeApi({ medicines: MEDICINES, logs: LOGS, logFailures: 10 })
    renderPage()
    const today = await screen.findByRole('region', { name: 'Today' })
    // The error is both visible text and the section's polite status text.
    await waitFor(() => expect(within(today).getByText(MEDICINE_LOGS_LOAD_ERROR, { selector: 'p:not(.sr-only)' })).toBeVisible())
    expect(screen.queryByRole('alert')).toBeNull()
    expect(document.querySelector('[aria-live="assertive"]')).toBeNull()
    const sectionStatus = [...today.querySelectorAll('[role="status"]')]
    expect(sectionStatus.some((node) => node.getAttribute('aria-live') === 'polite' && node.textContent === MEDICINE_LOGS_LOAD_ERROR)).toBe(true)
  })

  it('gives every page and editor control a 44 px target', async () => {
    const user = userEvent.setup()
    fakeApi({ medicines: MEDICINES, logs: LOGS })
    renderPage()
    await loadedPage()
    expect(smallTargets(document.body)).toEqual([])

    await user.click(screen.getByRole('button', { name: 'Add medicine' }))
    const dialog = screen.getByRole('dialog', { name: 'Add medicine' })
    await user.click(within(dialog).getByRole('button', { name: 'Add routine time' }))
    await user.click(within(dialog).getByRole('radio', { name: 'Selected days' }))
    expect(within(dialog).getByRole('checkbox', { name: 'Monday' })).toBeInTheDocument()
    expect(smallTargets(dialog)).toEqual([])
  })

  it('states Taken, Skipped, Not logged, and Archived in text that does not depend on color classes', async () => {
    fakeApi({ medicines: MEDICINES, logs: LOGS })
    renderPage()
    await loadedPage()

    const today = screen.getByRole('region', { name: 'Today' })
    const expected: Record<string, string> = { Iron: 'Taken', Zinc: 'Skipped', Magnesium: 'Not logged' }
    for (const [name, label] of Object.entries(expected)) {
      const row = within(today).getByRole('listitem', { name })
      const visible = within(row).getByText(label, { exact: true })
      expect(visible).not.toHaveClass('sr-only')
      expect(visible.closest('[aria-hidden="true"]')).toBeNull()
      // With every class stripped, the text alone still names the state.
      const bare = row.cloneNode(true) as HTMLElement
      for (const node of [bare, ...bare.querySelectorAll('*')]) node.removeAttribute('class')
      expect(bare).toHaveTextContent(`Personal log status: ${label}`)
    }
    const archived = within(screen.getByRole('list', { name: 'Archived' })).getByRole('listitem')
    expect(archived).toHaveTextContent('Old routine')
    expect(archived).toHaveTextContent(/· Archived/)
    expect(within(archived).getByRole('button', { name: 'Restore Old routine' })).toBeInTheDocument()
  })

  it('suppresses nonessential motion under reduced motion while loading, loaded, and in the editor', async () => {
    const user = userEvent.setup()
    media = mockMatchMedia(true)
    expect(window.matchMedia('(prefers-reduced-motion: reduce)').matches).toBe(true)
    const api = fakeApi({ medicines: MEDICINES, logs: LOGS, hold: true })
    renderPage()

    const loading = await screen.findByRole('status', { name: 'Loading your medicines' })
    expect(loading.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0)
    expect(unguardedMotion(document.body)).toEqual([])

    api.release()
    await loadedPage()
    expect(unguardedMotion(document.body)).toEqual([])

    await user.click(screen.getByRole('button', { name: 'Add medicine' }))
    const dialog = screen.getByRole('dialog', { name: 'Add medicine' })
    expect(dialog).toHaveClass('motion-reduce:transition-none', 'motion-reduce:transform-none')
    expect(unguardedMotion(document.body)).toEqual([])
  })

  it('stacks into one shrinkable column at 320 px and keeps that base structure through 1920 px', async () => {
    const user = userEvent.setup()
    fakeApi({ medicines: MEDICINES, logs: LOGS })
    renderPage()
    const page = await loadedPage()

    // Unprefixed classes define the 320 px layout; sm:/md:/lg: variants only add columns at wider
    // widths, so the same base structure must hold at every width.
    for (const width of VIEWPORTS) {
      setViewportWidth(width)
      expect(window.innerWidth).toBe(width)
      expect(page.querySelector('table')).toBeNull()
      expect(page).toHaveClass('flex', 'flex-col', 'min-w-0')
      const grids = [...page.querySelectorAll('.grid')]
      expect(grids.length).toBeGreaterThanOrEqual(3)
      for (const grid of grids) expect(grid).toHaveClass('grid-cols-1', 'min-w-0')
      for (const row of page.querySelectorAll('[class*="sm:flex-row"], [class*="md:flex-row"], [class*="lg:flex-row"]')) {
        expect(row).toHaveClass('flex-col', 'min-w-0')
      }
      const items = [...page.querySelectorAll('[data-occurrence-key], [data-medicine-id]')]
      expect(items.length).toBeGreaterThanOrEqual(5)
      for (const item of items) {
        expect(item).toHaveClass('flex', 'flex-col', 'min-w-0')
        expect([item, ...item.querySelectorAll('*')].filter((node) => node.classList.contains('whitespace-nowrap'))).toEqual([])
      }
      expect(wideElements(page, 320)).toEqual([])
    }

    setViewportWidth(320)
    await user.click(screen.getByRole('button', { name: 'Add medicine' }))
    const dialog = screen.getByRole('dialog', { name: 'Add medicine' })
    expect(dialog).toHaveClass('w-full', 'min-w-0')
    expect(tokens(dialog).filter((token) => token.startsWith('max-w-'))).toEqual([])
    expect(wideElements(dialog, 320)).toEqual([])
  })

  it('meets 4.5:1 contrast for every text and background token pair the Medicines page uses', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5)
    for (const [text, background, where] of PAIRS) {
      expect(TOKENS[text], text).toMatch(/^#[0-9a-fA-F]{6}$/)
      expect(TOKENS[background], background).toMatch(/^#[0-9a-fA-F]{6}$/)
      expect(contrastRatio(TOKENS[text], TOKENS[background]), `${text} on ${background} (${where})`)
        .toBeGreaterThanOrEqual(4.5)
    }
  })
})
