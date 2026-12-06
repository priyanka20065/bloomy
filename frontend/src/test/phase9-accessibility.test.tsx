/**
 * Phase 9 accessibility and responsiveness audit (task 12.5) across the five Phase 9 screens, rendered through
 * the app routes against an in-memory Record API. jsdom has no layout engine, so layout checks read classes
 * (helpers copied from medicines-accessibility.test.tsx).
 * Validates: Requirements 15.1, 15.2, 15.3, 15.4, 15.5, 15.7, 15.8, 15.9, 15.10, 15.11, 15.12, 15.13, 15.14, 15.16, 15.17, 18.10
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import twConfig from '../../tailwind.config.js?raw'
import { DAILY_CHECK_IN_COPY } from '../components/wellness/DailyCheckIn'
import { ToastProvider } from '../components/ui/Toast'
import { App } from '../App'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import {
  COMPOSER_HINT, COMPOSER_LABEL, MEMORY_CONTEXT_OFF, MEMORY_CONTEXT_ON, REPLY_ANNOUNCEMENT_PREFIX,
  SEND_LABEL, VOICE_LISTENING, VOICE_START_LABEL, VOICE_STOP_LABEL,
} from '../lib/companionCopy'
import { todayISO } from '../lib/dates'
import { PLANNER_ADD_PLAN, PLANNER_NEEDS_TEXT, PLANNER_TODAY, plannerAddPlanLabel } from '../lib/plannerCopy'
import { mockMatchMedia, type ControlledMediaQueryList } from './media'

vi.mock('../lib/speech', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/speech')>()),
  supportsLiveTranscription: () => true,
  createLiveTranscriber: () => ({ start: () => true, stop: () => '', text: () => '', pause: () => {}, resume: () => {}, dispose: () => {} }),
}))

const TODAY = todayISO()
const REPLY = 'Glad to hear it'
const SEEDED_REPLY = 'Morning! How did you sleep?'
const user: User = { id: 'u1', email: 'a@b.c', name: 'Ana', profile: { onboardingCompleted: true } }
interface Rec { id: string; type: string; clientId: string | null; date: string | null; data: Record<string, unknown>; createdAt: string; updatedAt: string }
const rec = (id: string, type: string, date: string | null, data: Record<string, unknown>): Rec =>
  ({ id, type, clientId: null, date, data, createdAt: '2025-01-01T00:00:00.000Z', updatedAt: '2025-01-01T00:00:00.000Z' })

const SEED: Rec[] = [
  rec('conv-1', 'conversation', null, {
    title: 'Morning',
    messages: [
      { mid: '123e4567-e89b-42d3-a456-426614174001', role: 'user', text: 'Good morning', at: '2025-01-01T08:00:00.000Z' },
      { mid: '123e4567-e89b-42d3-a456-426614174002', role: 'assistant', text: SEEDED_REPLY, at: '2025-01-01T08:00:05.000Z' },
    ],
  }),
  rec('mem-1', 'memory', null, { text: 'I drink tea at 7', category: 'routine', tags: ['tea'], pinned: true, archived: false, useAsContext: true }),
  rec('mem-2', 'memory', null, { text: 'Prefer gentle reminders', pinned: false, archived: false, useAsContext: false }),
  rec('task-1', 'task', TODAY, { title: 'Seeded errand' }),
  rec('appt-1', 'appointment', TODAY, { doctor: 'Dr Rao', time: '09:30', hub: 'pcos' }),
  rec('well-1', 'wellness_log', TODAY, { mood: 'calm' }),
]

const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
const urlOf = (input: RequestInfo | URL) => (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)

/** In-memory Record API plus AI status and chat. Conversation updates take 30 ms, like a real save. */
function fakeApi() {
  let store = structuredClone(SEED)
  let sequence = 0
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = urlOf(input)
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Partial<Rec> : {}
    if (url.startsWith('/api/me')) return json(user)
    if (url.startsWith('/api/ai/status')) return json({ foodScan: false, transcribe: false, chat: true })
    if (url.startsWith('/api/ai/chat')) return json({ reply: REPLY, provider: 'fake' })
    const m = /\/api\/records\/([a-z_]+)(?:\/([^?]+))?(?:\?(.*))?/.exec(url)
    if (!m) return json([])
    const [, type, id, qs] = m
    if (method === 'GET') {
      const q = new URLSearchParams(qs ?? '')
      const from = q.get('from') ?? '0000'
      const to = q.get('to') ?? '9999'
      return json(store.filter((r) => r.type === type && (!r.date || (r.date >= from && r.date <= to))))
    }
    if (method === 'DELETE') {
      store = store.filter((r) => r.id !== id)
      return new Response(null, { status: 204 })
    }
    if (type === 'conversation') await new Promise((resolve) => setTimeout(resolve, 30))
    const current = store.find((r) => r.id === id)
    sequence += 1
    const saved: Rec = { ...(current ?? rec(`new-${sequence}`, type, null, {})), clientId: body.clientId ?? current?.clientId ?? null, date: body.date ?? current?.date ?? null, data: body.data ?? {}, updatedAt: new Date().toISOString() }
    store = [saved, ...store.filter((r) => r.id !== saved.id)]
    return json(saved)
  }))
}

function renderAt(route: string) {
  fakeApi()
  localStorage.setItem(TOKEN_KEY, 'test-token')
  localStorage.setItem(USER_KEY, JSON.stringify(user))
  render(
    <MemoryRouter initialEntries={[{ pathname: '/splash', state: { from: route } }]}>
      <AuthProvider>
        <ToastProvider>
          <BunnyBusProvider bus={createReactionBus()}>
            <App />
          </BunnyBusProvider>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Skip' }))
}

/** The page's own section (the one owning its h2), excluding the app shell. */
async function pageRoot(title: string): Promise<HTMLElement> {
  return (await screen.findByRole('heading', { level: 2, name: title })).closest('section')!
}

interface ScreenCase { route: string; title: string; ready: () => Promise<unknown> }
const SCREENS: ScreenCase[] = [
  { route: '/buddy/chat', title: 'Chat', ready: () => screen.findByText(SEEDED_REPLY) },
  { route: '/buddy/voice-assistant', title: 'Voice Assistant', ready: () => screen.findByText(SEEDED_REPLY) },
  { route: '/buddy/remember-this', title: 'Remember This', ready: () => screen.findByText('I drink tea at 7') },
  { route: '/life/weekly-planner', title: 'Weekly Planner', ready: () => screen.findByRole('link', { name: /Seeded errand/ }) },
  { route: '/buddy/daily-check-in', title: 'Daily Check-in', ready: () => screen.findByText(DAILY_CHECK_IN_COPY.savedToday) },
]

async function openScreen(s: ScreenCase): Promise<HTMLElement> {
  renderAt(s.route)
  const page = await pageRoot(s.title)
  await s.ready()
  return page
}

async function tabTo(u: UserEvent, target: HTMLElement) {
  for (let i = 0; i < 120 && document.activeElement !== target; i += 1) await u.tab()
  expect(target).toHaveFocus()
}

const tokens = (element: Element): string[] => (element.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)
const describeElement = (element: Element): string => element.outerHTML.slice(0, 160)
const ancestorHas = (element: Element, predicate: (token: string) => boolean): boolean => {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) if (tokens(parent).some(predicate)) return true
  return false
}
const isMotion = (token: string): boolean =>
  !token.includes(':') &&
  ((token.startsWith('animate-') && token !== 'animate-none') || (token.startsWith('transition') && token !== 'transition-none'))
/** Tailwind `[&_tag]:` variant prefix, built by concatenation so the Tailwind content scanner never sees a broken class candidate. */
const descendantVariant = (tag: string): string => '[&_' + tag + ']:'

/** Animated elements with no `motion-safe:`/`motion-reduce:` guard of their own or from an ancestor's descendant variant. */
function unguardedMotion(root: Element): string[] {
  return [...root.querySelectorAll('*')]
    .filter((element) => tokens(element).some(isMotion))
    .filter((element) => {
      const tag = element.tagName.toLowerCase()
      return !tokens(element).some((token) => token.startsWith('motion-reduce:') || token.startsWith('motion-safe:')) &&
        !ancestorHas(element, (token) => token.startsWith(`motion-reduce:${descendantVariant(tag)}`))
    })
    .map(describeElement)
}

/** Unprefixed height classes that guarantee a target of at least 44 px. */
const TARGET = /^(?:min-)?h-(?:11|12|14|16|20|24|28|32|\[(?:4[4-9]|[5-9]\d)px\])$/

/** Controls without a 44 px class on themselves, their label, or an ancestor's `[&_tag]:min-h-11`; multi-row textareas pass. */
function smallTargets(root: Element): string[] {
  return [...root.querySelectorAll('button, a[href], select, textarea, input:not([type="hidden"])')]
    .filter((element) => {
      const tag = element.tagName.toLowerCase()
      const label = element.closest('label')
      if (tag === 'textarea' && Number(element.getAttribute('rows') ?? 0) >= 2) return false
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

/** [text token, background token, where Phase 9 uses it]. */
const PAIRS: Array<[string, string, string]> = [
  ['on-surface', 'surface', 'page headings'],
  ['on-surface-variant', 'surface', 'page introductions'],
  ['on-surface', 'surface-container-low', 'messages region, day sections, voice hero'],
  ['secondary', 'surface-container-low', 'You and Bunny message labels'],
  ['on-surface', 'surface-container-lowest', 'assistant bubble, memory text, planner links'],
  ['on-surface-variant', 'surface-container-lowest', 'hints, counters, unselected moods'],
  ['secondary', 'surface-container-lowest', 'memory toggles, planner icon buttons'],
  ['error', 'surface-container-lowest', 'field errors, Delete memory'],
  ['on-primary-container', 'primary-container', 'user bubble, Add a memory, selected mood'],
  ['on-primary', 'primary', 'Send, Today chip, listening mic'],
  ['on-tertiary-fixed-variant', 'tertiary-fixed', 'Used as context chip'],
  ['on-secondary-fixed-variant', 'secondary-fixed', 'Pinned chip'],
  ['on-primary-fixed-variant', 'primary-fixed', 'memory category chip'],
  ['on-surface-variant', 'surface-container-high', 'Not used as context, Not saved yet today'],
  ['on-surface', 'blush', 'today section, secondary pills'],
  ['on-error-container', 'error-container', 'action and send errors'],
  ['primary', 'surface-container-lowest', 'Bunny label, pending text'],
  ['tertiary', 'surface-container-lowest', 'Check-in saved status'],
]

let media: ControlledMediaQueryList | null = null
afterEach(() => {
  media?.restore()
  media = null
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: initialWidth })
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('Phase 9 accessibility', () => {
  it('labels fields and links validation errors to their controls', async () => {
    const u = userEvent.setup()
    renderAt('/buddy/chat')
    expect(await screen.findByRole('textbox', { name: COMPOSER_LABEL })).toHaveAccessibleDescription(new RegExp(COMPOSER_HINT.replace(/[.+]/g, '\\$&')))
    cleanup()

    renderAt('/buddy/remember-this')
    await u.click(await screen.findByRole('button', { name: 'Add a memory' }))
    const dialog = screen.getByRole('dialog', { name: 'New memory' })
    await u.click(within(dialog).getByRole('button', { name: 'Save memory' }))
    const text = within(dialog).getByRole('textbox', { name: 'What should Bloomly remember?' })
    const error = within(dialog).getByText('Write something to remember.')
    expect(text).toHaveAttribute('aria-invalid', 'true')
    expect(text.getAttribute('aria-describedby')?.split(' ')).toContain(error.id)
    cleanup()

    renderAt('/life/weekly-planner')
    const plan = await screen.findByRole('textbox', { name: plannerAddPlanLabel(TODAY) })
    await u.click(within(plan.closest('form')!).getByRole('button', { name: PLANNER_ADD_PLAN }))
    expect(plan).toHaveAttribute('aria-invalid', 'true')
    expect(plan).toHaveAccessibleDescription(PLANNER_NEEDS_TEXT)
    cleanup()

    renderAt('/buddy/daily-check-in')
    const calm = await screen.findByRole('radio', { name: 'Calm' })
    expect(calm).toHaveAttribute('aria-checked', 'true')
    await u.click(calm)
    await u.click(screen.getByRole('button', { name: 'Save check-in' }))
    expect(screen.getByRole('form', { name: DAILY_CHECK_IN_COPY.title })).toHaveAccessibleDescription(DAILY_CHECK_IN_COPY.empty)
  })

  it('sends a chat message with the keyboard only and announces the reply politely', async () => {
    const u = userEvent.setup()
    renderAt('/buddy/chat')
    await screen.findByText(SEEDED_REPLY)
    const composer = screen.getByRole('textbox', { name: COMPOSER_LABEL })
    await tabTo(u, composer)
    await u.keyboard('Feeling good today')
    await u.keyboard('{Enter}')

    const messages = screen.getByRole('region', { name: 'Messages' })
    expect(await within(messages).findByText(REPLY)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'New chat' })).toBeEnabled())
    const live = document.querySelector('section[aria-label="Chat with Bunny"] > p[role="status"]')!
    expect(live).toHaveAttribute('aria-live', 'polite')
    await waitFor(() => expect(live).toHaveTextContent(`${REPLY_ANNOUNCEMENT_PREFIX} ${REPLY}`))
    expect(composer).toHaveFocus()
    expect(composer).toHaveValue('')
    expect(screen.getByRole('button', { name: SEND_LABEL })).toBeInTheDocument()
    expect(document.querySelector('[aria-live="assertive"]')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('keeps Tab inside the memory editor and delete dialog and returns focus to the opener', async () => {
    const u = userEvent.setup()
    renderAt('/buddy/remember-this')
    await screen.findByText('I drink tea at 7')

    const add = screen.getByRole('button', { name: 'Add a memory' })
    add.focus()
    await u.keyboard('{Enter}')
    const editor = await screen.findByRole('dialog', { name: 'New memory' })
    await waitFor(() => expect(within(editor).getByRole('textbox', { name: /remember/ })).toHaveFocus())
    for (let i = 0; i < 12; i += 1) {
      await u.tab()
      expect(editor.contains(document.activeElement), `editor Tab ${i + 1}`).toBe(true)
    }
    await u.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(add).toHaveFocus())

    const remove = screen.getAllByRole('button', { name: /^Delete memory:/ })[0]
    remove.focus()
    await u.keyboard('{Enter}')
    const confirm = await screen.findByRole('alertdialog', { name: 'Delete this memory?' })
    await waitFor(() => expect(within(confirm).getByRole('button', { name: 'Keep memory' })).toHaveFocus())
    for (let i = 0; i < 6; i += 1) {
      await u.tab({ shift: i % 2 === 1 })
      expect(confirm.contains(document.activeElement), `delete Tab ${i + 1}`).toBe(true)
    }
    await u.click(within(confirm).getByRole('button', { name: 'Keep memory' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    await waitFor(() => expect(remove).toHaveFocus())
  })

  it.each(SCREENS)('$title: 44 px controls, polite live region, guarded motion, and no horizontal scroll', async (s) => {
    media = mockMatchMedia(true)
    expect(window.matchMedia('(prefers-reduced-motion: reduce)').matches).toBe(true)
    const page = await openScreen(s)

    expect(smallTargets(page), 'controls under 44 px').toEqual([])
    const polite = [...page.querySelectorAll('[role="status"], [aria-live="polite"]')]
    expect(polite.some((node) => node.getAttribute('aria-live') === 'polite' || node.getAttribute('role') === 'status')).toBe(true)
    expect(page.querySelector('[aria-live="assertive"]')).toBeNull()
    expect(unguardedMotion(page), 'unguarded motion').toEqual([])

    for (const width of VIEWPORTS) {
      setViewportWidth(width)
      expect(window.innerWidth).toBe(width)
      expect(page).toHaveClass('flex', 'flex-col', 'min-w-0')
      for (const grid of page.querySelectorAll('.grid')) expect(grid).toHaveClass('grid-cols-1', 'min-w-0')
      const containers = [...page.querySelectorAll('[data-memory-id], ol > li, .grid > section, [aria-label="Latest exchange"]')]
      for (const item of containers) {
        expect([item, ...item.querySelectorAll('*')].filter((node) => tokens(node).includes('whitespace-nowrap')).map(describeElement)).toEqual([])
      }
      expect(wideElements(page, 320), `wide at ${width}`).toEqual([])
    }
  })

  it('states memory, planner, check-in, and voice states in text, not color alone', async () => {
    const u = userEvent.setup()
    renderAt('/buddy/remember-this')
    await screen.findByText('I drink tea at 7')
    const pinned = document.querySelector<HTMLElement>('[data-memory-id="mem-1"]')!
    const plain = document.querySelector<HTMLElement>('[data-memory-id="mem-2"]')!
    expect(within(pinned).getByText('Pinned')).toBeVisible()
    expect(within(pinned).getByText(MEMORY_CONTEXT_ON)).toBeVisible()
    expect(within(plain).getByText(MEMORY_CONTEXT_OFF)).toBeVisible()
    expect(within(pinned).getByRole('button', { name: /^Pin memory:/ })).toHaveAttribute('aria-pressed', 'true')
    expect(within(plain).getByRole('button', { name: /^Use as context for Bunny:/ })).toHaveAttribute('aria-pressed', 'false')
    cleanup()

    renderAt('/life/weekly-planner')
    const today = (await screen.findByRole('link', { name: /Seeded errand/ })).closest('section')!
    expect(today).toHaveAttribute('aria-current', 'date')
    const chip = within(today).getByText(PLANNER_TODAY, { exact: true })
    expect(chip).not.toHaveClass('sr-only')
    cleanup()

    renderAt('/buddy/daily-check-in')
    const saved = await screen.findByText(DAILY_CHECK_IN_COPY.savedToday)
    expect(saved).not.toHaveClass('sr-only')
    cleanup()

    renderAt('/buddy/voice-assistant')
    const mic = await screen.findByRole('button', { name: VOICE_START_LABEL })
    expect(mic).toHaveAttribute('aria-pressed', 'false')
    await u.click(mic)
    expect(screen.getByRole('button', { name: VOICE_STOP_LABEL })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText(VOICE_LISTENING)).toBeVisible()
  })

  it('meets 4.5:1 contrast for the text and background token pairs Phase 9 uses', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5)
    for (const [text, background, where] of PAIRS) {
      expect(TOKENS[text], text).toMatch(/^#[0-9a-fA-F]{6}$/)
      expect(TOKENS[background], background).toMatch(/^#[0-9a-fA-F]{6}$/)
      expect(contrastRatio(TOKENS[text], TOKENS[background]), `${text} on ${background} (${where})`).toBeGreaterThanOrEqual(4.5)
    }
  })
})
