/**
 * Medical History accessibility, responsiveness, and safety copy (task 11.10).
 * medical-history-page.test.tsx covers page behavior; this file checks the cross-cutting accessibility rules.
 */
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import twConfig from '../../tailwind.config.js?raw'
import { HISTORY_SOURCE_LABELS } from '../components/medical-history/HistorySourceLabel'
import { HISTORY_STATUS_LABELS } from '../components/medical-history/historyPresentation'
import {
  MEDICAL_HISTORY_EMERGENCY_NOTICE,
  MEDICAL_HISTORY_RECORD_NOTICE,
  MEDICAL_HISTORY_SAFETY_NOTICE,
  MEDICAL_HISTORY_SOURCE_NOTICE,
} from '../components/medical-history/MedicalHistoryIntroduction'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import type { HistorySource } from '../lib/medicalHistory'
import type { RecordView } from '../lib/records'
import { MedicalHistory } from '../pages/MedicalHistory'
import { mockMatchMedia, type ControlledMediaQueryList } from './media'

type StoredRecord = RecordView<Record<string, unknown>>

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const requestUrl = (input: RequestInfo | URL): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url

/** Read-only Record API: GET lists only. The History list can be held to show the loading state. */
function fakeApi(history: StoredRecord[], hold = false) {
  const writes: string[] = []
  let release = () => {}
  const held = hold ? new Promise<void>((resolve) => { release = () => resolve() }) : Promise.resolve()
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = requestUrl(input)
    const method = init?.method ?? 'GET'
    if (method !== 'GET') {
      writes.push(`${method} ${url}`)
      return json({ error: 'Unexpected write' }, 405)
    }
    const match = /^\/api\/records\/([a-z_]+)/.exec(url)
    if (!match) return json({ error: 'Unexpected request' }, 404)
    if (match[1] !== 'medical_history') return json([])
    await held
    return json(history)
  }))
  return { writes, release: () => release() }
}

const historyRow = (id: string, data: Record<string, unknown>, date: string | null = null): StoredRecord => ({
  id,
  type: 'medical_history',
  clientId: null,
  date,
  data: { archived: false, source: 'user_entered', ...data },
  createdAt: '2024-01-01T00:00:00.000Z',
  updatedAt: '2024-01-01T00:00:00.000Z',
})

const ROWS: StoredRecord[] = [
  historyRow('condition-1', { kind: 'condition', title: 'Migraine history', status: 'active', tags: ['Headaches'] }, '2020-03-15'),
  historyRow('allergy-1', { kind: 'allergy', title: 'Pollen allergy', status: 'unknown', year: 2018, severity: 'mild', source: 'profile_import' }),
  historyRow('surgery-1', { kind: 'surgery', title: 'Knee surgery', year: 2015, clinician: 'Dr. Lee', place: 'City Clinic' }),
  historyRow('archived-1', { kind: 'injury', title: 'Ankle sprain', status: 'resolved', archived: true }, '2019-06-01'),
]

function renderPage() {
  localStorage.setItem(TOKEN_KEY, 'history-a11y-token')
  localStorage.setItem(USER_KEY, JSON.stringify({
    id: 'user-1',
    email: 'history@example.com',
    name: 'History User',
    profile: { onboardingCompleted: true, conditions: ['Asthma'] },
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

/** Waits for History and every related list, so the whole loaded page is in the DOM. */
async function loadedPage(): Promise<HTMLElement> {
  const add = await screen.findByRole('button', { name: 'Add history item' })
  await screen.findByText('No lab result links are available.')
  await screen.findByText('No appointment links are available.')
  await screen.findByText('No health-note links are available.')
  return add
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

/** Unprefixed widths wider than a 320 px viewport, which would force horizontal page scrolling. */
function wideElements(root: Element): string[] {
  return [...root.querySelectorAll('*')]
    .filter((element) => tokens(element).some((token) => {
      if (['w-screen', 'w-max', 'min-w-max'].includes(token)) return true
      const px = /^(?:min-)?w-\[(\d+)px\]$/.exec(token)
      if (px) return Number(px[1]) > 320
      const scale = /^(?:min-)?w-(\d+)$/.exec(token)
      return scale !== null && Number(scale[1]) * 4 > 320
    }))
    .map(describeElement)
}

const VIEWPORTS = [320, 768, 1024, 1440, 1920]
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

/** [text token, background token, where Medical History uses it]. */
const PAIRS: Array<[string, string, string]> = [
  ['on-surface', 'surface', 'page and section headings'],
  ['on-surface-variant', 'surface', 'page introduction and section descriptions'],
  ['secondary', 'surface', 'entries shown count, Import from profile'],
  ['on-primary-fixed-variant', 'primary-fixed', 'safety notices, kind chips, profile-imported source'],
  ['on-secondary-fixed-variant', 'secondary-fixed', 'status chips'],
  ['on-tertiary-fixed-variant', 'tertiary-fixed', 'user-entered source, tags'],
  ['on-surface', 'surface-container-lowest', 'entry titles, field labels and values, dialog title'],
  ['on-surface-variant', 'surface-container-lowest', 'hints, notes, unselected view, dialog description'],
  ['secondary', 'surface-container-lowest', 'entry dates, Archive, Clear filters, Keep it'],
  ['on-primary-container', 'primary-container', 'Add history item, Edit, selected view'],
  ['error', 'surface-container-lowest', 'Delete and field errors'],
  ['on-error-container', 'error-container', 'load and action errors'],
  ['on-surface', 'surface-container-low', 'related headings, editor source row'],
  ['on-surface-variant', 'surface-container-low', 'archived note, related descriptions'],
  ['secondary', 'surface-container-low', 'entered clinician and place labels'],
  ['on-surface-variant', 'surface-container-highest', 'Archived chip'],
  ['on-surface', 'sage', 'active conditions count'],
  ['on-surface', 'lavender', 'allergies count'],
  ['on-primary', 'primary', 'Yes, delete'],
]

const NOTICES = [
  MEDICAL_HISTORY_SOURCE_NOTICE,
  MEDICAL_HISTORY_SAFETY_NOTICE,
  MEDICAL_HISTORY_RECORD_NOTICE,
  MEDICAL_HISTORY_EMERGENCY_NOTICE,
]

/** Diagnostic or treatment wording that may appear only inside the safety notices. */
const CLINICAL = /\b(?:diagnos\w*|treat(?:s|ed|ing|ments?)?|prescri\w*|cur(?:e|es|ed|ing)|therap\w*|remed(?:y|ies)|dosages?|medical advice)\b/i

let media: ControlledMediaQueryList | null = null

afterEach(() => {
  media?.restore()
  media = null
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: initialWidth })
  vi.unstubAllGlobals()
})

/** Validates: Requirements 8.9, 8.10, 13.8, 13.9, 15.2, 15.5 to 15.17, 18.11 */
describe('Medical History accessibility', () => {
  it('labels editor fields, marks required ones, links errors, and keeps keyboard focus in the dialog', async () => {
    const user = userEvent.setup()
    const api = fakeApi(ROWS)
    renderPage()
    const add = await loadedPage()

    add.focus()
    await user.keyboard('{Enter}')
    const dialog = screen.getByRole('dialog', { name: 'Add history item' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(dialog).toHaveAccessibleDescription(
      'Add or update information in your personal history. Required fields are marked.',
    )
    const kind = within(dialog).getByRole('combobox', { name: /^Kind\s*\(required\)$/ })
    const title = within(dialog).getByRole('textbox', { name: /^Title\s*\(required\)$/ })
    expect(title).toHaveFocus()
    expect(kind).toBeRequired()
    expect(title).toBeRequired()
    expect(within(dialog).getByRole('combobox', { name: 'Status' }))
      .toHaveAccessibleDescription('Choose a status only if it helps you organize this item.')
    for (const label of ['Status', 'Exact date', 'Year', 'Clinician', 'Place', 'Notes', 'Tags']) {
      const field = within(dialog).getByLabelText(label)
      expect(field, label).not.toBeRequired()
      expect(field, label).not.toHaveAttribute('aria-invalid')
    }

    const save = within(dialog).getByRole('button', { name: 'Save history item' })
    await user.click(save)
    await waitFor(() => expect(title).toHaveFocus())
    const error = within(dialog).getByText('Enter a title.')
    expect(error).toHaveAttribute('role', 'alert')
    expect(title).toHaveAttribute('aria-invalid', 'true')
    expect(title).toHaveAttribute('aria-describedby', error.id)
    expect(title).toHaveAccessibleDescription('Enter a title.')
    expect(kind).not.toHaveAttribute('aria-invalid')

    // Tab and Shift+Tab wrap inside the modal instead of reaching the page behind it.
    save.focus()
    await user.tab()
    expect(within(dialog).getByRole('button', { name: 'Close dialog' })).toHaveFocus()
    await user.tab({ shift: true })
    expect(save).toHaveFocus()

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(add).toHaveFocus()
    expect(api.writes).toEqual([])
  })

  it('announces outcomes politely and shows each entry source and status as text', async () => {
    const user = userEvent.setup()
    fakeApi(ROWS)
    renderPage()
    await loadedPage()

    expect(document.querySelector('[aria-live="assertive"]')).toBeNull()
    const outcome = document.querySelector<HTMLElement>('p.sr-only[role="status"]')
    expect(outcome).toHaveAttribute('aria-live', 'polite')
    expect(outcome).toHaveAttribute('aria-atomic', 'true')
    expect(outcome?.textContent).toBe('')

    const cues: Record<string, [status: string, source: HistorySource]> = {
      'condition-1': [HISTORY_STATUS_LABELS.active, 'user_entered'],
      'allergy-1': [HISTORY_STATUS_LABELS.unknown, 'profile_import'],
      'surgery-1': ['Status not recorded', 'user_entered'],
    }
    const cards = [...document.querySelectorAll<HTMLElement>('[data-history-id]')]
    expect(cards.map((card) => card.dataset.historyId).sort()).toEqual(Object.keys(cues).sort())
    for (const card of cards) {
      const [status, source] = cues[card.dataset.historyId!]
      const classification = within(card).getByLabelText('Entry classification')
      expect(within(classification).getByText(status)).not.toHaveClass('sr-only')
      const sourceLabel = classification.querySelector(`[data-history-source="${source}"]`)
      expect(sourceLabel).toHaveTextContent(HISTORY_SOURCE_LABELS[source])
      expect(sourceLabel).toHaveAttribute('aria-label', `Source: ${HISTORY_SOURCE_LABELS[source]}`)
    }
    for (const link of within(screen.getByTestId('medical-history-summary-cards')).getAllByRole('link')) {
      expect(link).toHaveAccessibleName(/\. Source: .+\. Status: .+\. View this entry on this page\.$/)
    }

    const count = screen.getByText('3 entries shown')
    expect(count).toHaveAttribute('aria-live', 'polite')
    await user.selectOptions(screen.getByLabelText('Kind'), 'allergy')
    expect(count).toHaveTextContent('1 entry shown')
  })

  it('stops animation under reduced motion and gives every control a 44 px target', async () => {
    const user = userEvent.setup()
    media = mockMatchMedia(true)
    const api = fakeApi(ROWS, true)
    renderPage()

    const loading = screen.getByRole('status', { name: 'Loading your medical history' })
    expect(loading.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0)
    expect(unguardedMotion(document.body)).toEqual([])

    api.release()
    const add = await loadedPage()
    expect(unguardedMotion(document.body)).toEqual([])
    expect(smallTargets(document.body)).toEqual([])

    await user.click(add)
    const dialog = screen.getByRole('dialog', { name: 'Add history item' })
    await user.selectOptions(within(dialog).getByRole('combobox', { name: /^Kind/ }), 'allergy')
    await user.type(within(dialog).getByLabelText('Tags'), 'Spring')
    await user.click(within(dialog).getByRole('button', { name: 'Add tag' }))
    expect(within(dialog).getByRole('button', { name: 'Remove tag Spring' })).toBeInTheDocument()
    expect(unguardedMotion(document.body)).toEqual([])
    expect(smallTargets(dialog)).toEqual([])
  })

  it('stacks into one shrinkable column at 320 px and keeps that structure through 1920 px', async () => {
    fakeApi(ROWS)
    renderPage()
    await loadedPage()
    const page = screen.getByRole('heading', { level: 2, name: 'Medical History' }).closest('header')!.parentElement!

    // jsdom has no layout engine, so scrollWidth cannot reveal horizontal overflow. This checks the structural
    // classes that keep content inside the viewport instead. Unprefixed classes define the 320 px layout, and
    // sm:/md:/xl: variants only add columns at wider widths, so the same base structure must hold at every width.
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
      for (const card of page.querySelectorAll('[data-history-id]')) expect(card).toHaveClass('min-w-0', 'overflow-hidden')
      expect(wideElements(page)).toEqual([])
    }
  })

  it('meets 4.5:1 token contrast and keeps the safety notices without diagnostic or treatment copy', async () => {
    const user = userEvent.setup()
    fakeApi(ROWS)
    renderPage()
    const add = await loadedPage()

    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5)
    for (const [text, background, where] of PAIRS) {
      expect(TOKENS[text], text).toMatch(/^#[0-9a-fA-F]{6}$/)
      expect(TOKENS[background], background).toMatch(/^#[0-9a-fA-F]{6}$/)
      expect(contrastRatio(TOKENS[text], TOKENS[background]), `${text} on ${background} (${where})`)
        .toBeGreaterThanOrEqual(4.5)
    }

    const notices = screen.getByRole('heading', { level: 3, name: 'About this organizer' }).closest('aside')!
    for (const notice of NOTICES) expect(within(notices).getByText(notice)).toBeInTheDocument()
    expect(notices).toHaveTextContent(/personal organizer\. It does not prescribe or diagnose\./)
    expect(notices).toHaveTextContent(/not an official medical record or emergency medical ID\./)
    expect(notices).toHaveTextContent(/Do not rely on Bloomly data for urgent or emergency care\./)

    // The editor's hints and allergy details are part of the page copy as well.
    await user.click(add)
    await user.selectOptions(within(screen.getByRole('dialog')).getByRole('combobox', { name: /^Kind/ }), 'allergy')
    let rest = document.body.textContent ?? ''
    for (const notice of NOTICES) rest = rest.split(notice).join(' ')
    expect(rest).not.toMatch(CLINICAL)
  })
})
