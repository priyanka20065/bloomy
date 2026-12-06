// Phase 8 task 15.10: Private Vault accessibility, responsiveness, and protected status announcements.
// Requirements 15.3, 15.5, 15.6, 15.7, 15.8, 15.9, 15.10, 15.11, 15.12, 15.13, 15.14, 15.15, 15.16, 15.17, 18.11
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import twConfig from '../../tailwind.config.js?raw'
import { VAULT_PAGE_ANNOUNCEMENTS } from '../components/vault/VaultUnlocked'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import type { FileMeta } from '../lib/filesApi'
import { VAULT_UNLOCK_ERROR } from '../lib/hooks/useVaultGate'
import type { RecordView } from '../lib/records'
import type { VaultItemData } from '../lib/vault'
import { PrivateVault } from '../pages/PrivateVault'
import { mockMatchMedia } from './media'

const PASSWORD = 'correct-password'
const currentUser: User = {
  id: 'user-1',
  email: 'ana@example.com',
  name: 'Ana',
  profile: { onboardingCompleted: true },
}

const TAX_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const CARD_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const FILE_A = '11111111-1111-4111-8111-111111111111'
const FILE_B = '22222222-2222-4222-8222-222222222222'
const FILE_C = '33333333-3333-4333-8333-333333333333'

const vaultRecord = (id: string, data: VaultItemData, date: string | null): RecordView<VaultItemData> => ({
  id,
  type: 'vault_item',
  clientId: null,
  date,
  data,
  createdAt: '2026-03-01T09:00:00Z',
  updatedAt: '2026-03-01T09:00:00Z',
})

const ITEMS = [
  vaultRecord(TAX_ID, {
    title: 'Tax return 2025',
    category: 'bill',
    favorite: false,
    archived: false,
    fileIds: [FILE_A, FILE_B],
  }, '2026-03-01'),
  vaultRecord(CARD_ID, {
    title: 'Insurance card',
    category: 'insurance',
    provider: 'Northwind Health',
    favorite: false,
    archived: true,
    fileIds: [FILE_C],
  }, null),
]

const fileMeta = (id: string, originalName: string, contentType: string): FileMeta => ({
  id,
  purpose: 'vault',
  contentType,
  sizeBytes: 2048,
  originalName,
  createdAt: '2026-03-01T09:00:00Z',
})

const FILES = [
  fileMeta(FILE_A, 'tax-page-1.pdf', 'application/pdf'),
  fileMeta(FILE_B, 'tax-page-2.png', 'image/png'),
  fileMeta(FILE_C, 'insurance-card.jpg', 'image/jpeg'),
]

/** Every protected title, provider, and file name these tests put on screen. */
const PROTECTED = ['Tax return', 'Insurance card', 'Northwind Health', 'tax-page-1.pdf', 'tax-page-2.png', 'insurance-card.jpg']

const jsonResponse = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const requestUrl = (input: RequestInfo | URL): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url

/** A tiny in-memory Auth, Record, and Files API for one signed-in user. */
const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(requestUrl(input), 'http://localhost')
  const method = init?.method ?? 'GET'
  if (method === 'POST' && url.pathname === '/api/auth/login') {
    const { password } = JSON.parse(String(init?.body)) as { password: string }
    return password === PASSWORD
      ? jsonResponse(200, { token: 'discarded-reauthentication-token', user: currentUser })
      : jsonResponse(401, { error: 'Incorrect email or password' })
  }
  if (method === 'GET' && url.pathname === '/api/records/vault_item') return jsonResponse(200, ITEMS)
  if (method === 'GET' && url.pathname === '/api/files') return jsonResponse(200, FILES)
  const recordId = /^\/api\/records\/vault_item\/([^/]+)$/.exec(url.pathname)?.[1]
  if (recordId !== undefined && method === 'PUT') {
    const body = JSON.parse(String(init?.body)) as { date: string | null; data: VaultItemData }
    return jsonResponse(200, vaultRecord(recordId, body.data, body.date))
  }
  return jsonResponse(500, { error: `Unexpected ${method} ${url.pathname}` })
})

const renderVault = () =>
  render(
    <AuthProvider>
      <PrivateVault />
    </AuthProvider>,
  )

async function unlock(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Account password'), PASSWORD)
  await user.click(screen.getByRole('button', { name: 'Unlock' }))
  await screen.findByText('Vault unlocked.')
}

const classTokens = (element: Element): string[] =>
  (element.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)

/** Utility classes that move things. `transition-none` and `animate-none` switch motion off. */
const MOTION_TOKEN = /^(?:transition(?!-none$)(?:-\S+)?|animate-(?!none$)\S+|active:scale-\S+)$/

/** Every animated element turns its motion off under Reduced_Motion, or its container does for its buttons. */
function expectReducedMotion(root: HTMLElement) {
  const animated = [root, ...Array.from(root.querySelectorAll<HTMLElement>('[class]'))].filter((element) =>
    classTokens(element).some((token) => MOTION_TOKEN.test(token)),
  )
  expect(animated.length).toBeGreaterThan(0)
  for (const element of animated) {
    const own = classTokens(element).some((token) => token.startsWith('motion-reduce:'))
    const inherited =
      element.tagName === 'BUTTON' && element.closest('[class*="motion-reduce:[&_button]"]') !== null
    expect(own || inherited, element.outerHTML.slice(0, 200)).toBe(true)
  }
}

/** Heights of 2.75rem (44 px) or more, including explicit pixel heights such as `min-h-[52px]`. */
const TARGET_TOKEN = /^(?:min-)?h-(?:11|12|14|16|\[(?:4[4-9]|[5-9]\d)px\])$/

/** Every button is at least 44 px tall, by its own class or its container's `[&_button]:min-h-11`. */
function expectTouchTargets(root: HTMLElement) {
  const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('button'))
  expect(buttons.length).toBeGreaterThan(0)
  for (const button of buttons) {
    const own = classTokens(button).some((token) => TARGET_TOKEN.test(token))
    const inherited = button.closest('[class*="[&_button]:min-h-11"]') !== null
    expect(own || inherited, button.getAttribute('aria-label') ?? button.textContent ?? '').toBe(true)
  }
}

/** Mobile-first structure: one card column, shrinkable cells, wrapping titles, nothing wider than 320 px. */
function expectStackedLayout(container: HTMLElement) {
  expect(container.querySelector('table')).toBeNull()
  const list = screen.getByRole('list', { name: 'Documents' })
  expect(list).toHaveClass('grid', 'grid-cols-1', 'min-w-0')
  expect(list.children).toHaveLength(ITEMS.length)
  for (const cell of Array.from(list.children)) expect(cell).toHaveClass('min-w-0')
  for (const card of screen.getAllByRole('article')) {
    expect(card).toHaveClass('min-w-0')
    expect(within(card).getByRole('heading', { level: 4 })).toHaveClass('break-words')
  }
  for (const element of Array.from(container.querySelectorAll('[class]'))) {
    for (const token of classTokens(element)) {
      // Unprefixed classes are the ones a 320 px screen gets; wider columns come only from sm:/md:/xl:.
      if (token.startsWith('grid-cols-')) expect(token).toBe('grid-cols-1')
      const fixed = /^(?:min-)?w-\[(\d+)px\]$/.exec(token)
      if (fixed) expect(Number(fixed[1])).toBeLessThanOrEqual(320)
      expect(token).not.toBe('w-screen')
    }
  }
}

const VIEWPORTS = [320, 768, 1024, 1440, 1920]

function setViewport(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width })
  window.dispatchEvent(new Event('resize'))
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

/** [text token, background token, where the Vault uses it]. */
const PAIRS: Array<[string, string, string]> = [
  ['on-surface', 'surface', 'page title'],
  ['secondary', 'surface', 'Vault unlocked status and document count'],
  ['on-surface', 'surface-container-low', 'lock status, toolbar heading and labels'],
  ['on-surface-variant', 'surface-container-low', 'idle, storage, access, and gate notices; search hint'],
  ['on-surface', 'surface-container-lowest', 'password and editor fields, card titles and values, dialog title'],
  ['on-surface-variant', 'surface-container-lowest', 'gate notices, field hints, required markers'],
  ['secondary', 'surface-container-lowest', 'card labels; Favorite, Archive, Lock, and Clear filters buttons'],
  ['on-primary-container', 'primary-container', 'Unlock, Add document, and Edit buttons'],
  ['on-secondary-fixed-variant', 'secondary-fixed', 'category badge'],
  ['on-primary-fixed-variant', 'primary-fixed', 'Favorite badge'],
  ['on-surface-variant', 'surface-container-highest', 'Archived badge'],
  ['on-tertiary-fixed-variant', 'tertiary-fixed', 'tag badges'],
  ['error', 'surface-container-lowest', 'Delete button and field errors'],
  ['on-error', 'error', 'destructive confirm button'],
  ['on-error-container', 'error-container', 'unlock error and Vault notices'],
]

describe('Private Vault accessibility', () => {
  beforeEach(() => {
    fetchMock.mockClear()
    vi.stubGlobal('fetch', fetchMock)
    localStorage.setItem(TOKEN_KEY, 'current-session-token')
    localStorage.setItem(USER_KEY, JSON.stringify(currentUser))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('labels the locked gate, links the wrong-password error, and announces the lock state politely', async () => {
    const user = userEvent.setup()
    renderVault()

    const password = screen.getByLabelText('Account password')
    expect(password).toBeRequired()
    expect(password).toHaveAttribute('type', 'password')
    expect(password).not.toHaveAttribute('aria-invalid')
    expect(password).toHaveAccessibleDescription(/Enter the account password for\s*ana@example\.com/)
    await waitFor(() => expect(password).toHaveFocus())

    const status = screen.getByText('Vault locked.')
    expect(status).toHaveAttribute('role', 'status')
    expect(status).toHaveAttribute('aria-live', 'polite')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    // Keyboard only: type, submit with Enter, then Tab from the field to Unlock.
    await user.keyboard('wrong-password{Enter}')
    const error = await screen.findByRole('alert')
    expect(error).toHaveTextContent(VAULT_UNLOCK_ERROR)
    expect(password).toHaveAttribute('aria-invalid', 'true')
    expect(password.getAttribute('aria-describedby')?.split(' ')).toContain(error.id)
    expect(password).toHaveValue('')
    await waitFor(() => expect(password).toHaveFocus())
    expect(status).toHaveTextContent('Vault locked.')
    await user.tab()
    expect(screen.getByRole('button', { name: 'Unlock' })).toHaveFocus()
  })

  it('opens the editor by keyboard with initial focus, required markers, linked errors, and Escape back to Add document', async () => {
    const user = userEvent.setup()
    renderVault()
    await unlock(user)
    await screen.findByRole('article', { name: 'Tax return 2025' })
    const heading = screen.getByRole('heading', { level: 2, name: 'Private Vault' })
    await waitFor(() => expect(heading).toHaveFocus())

    await user.tab()
    const add = screen.getByRole('button', { name: 'Add document' })
    expect(add).toHaveFocus()
    await user.keyboard('{Enter}')

    const editor = screen.getByRole('dialog', { name: 'Add vault item' })
    expect(editor).toHaveAttribute('aria-modal', 'true')
    expect(editor).toHaveAccessibleDescription(/Required fields are marked\./)
    const title = within(editor).getByRole('textbox', { name: /^Title\s*\(required\)$/ })
    const category = within(editor).getByRole('combobox', { name: /^Category\s*\(required\)$/ })
    const files = within(editor).getByLabelText(/^Choose files\s*\(required\)$/)
    await waitFor(() => expect(title).toHaveFocus())
    expect(title).toBeRequired()
    expect(category).toBeRequired()
    expect(files).toHaveAttribute('aria-required', 'true')
    expect(within(editor).getAllByText('(required)')).toHaveLength(3)

    await user.click(within(editor).getByRole('button', { name: 'Save vault item' }))
    const linked: Array<[HTMLElement, string]> = [
      [title, 'Enter a title.'],
      [category, 'Choose a category.'],
      [files, 'Choose at least one file to upload.'],
    ]
    for (const [control, message] of linked) {
      const fieldError = within(editor).getByText(message)
      expect(fieldError).toHaveAttribute('role', 'alert')
      expect(control).toHaveAttribute('aria-invalid', 'true')
      expect(control.getAttribute('aria-describedby')?.split(' ')).toContain(fieldError.id)
    }
    await waitFor(() => expect(title).toHaveFocus())

    // Choosing a file clears its error and is announced in the dialog's polite status region.
    await user.upload(files, new File(['%PDF-1.7'], 'scan.pdf', { type: 'application/pdf' }))
    expect(within(editor).getByText('Selected 1 file.')).toHaveAttribute('aria-live', 'polite')
    expect(files).not.toHaveAttribute('aria-invalid')

    await user.click(title)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await waitFor(() => expect(add).toHaveFocus())
  })

  it('announces saves politely, shows Favorite and Archived as text, and leaks no protected names after Lock', async () => {
    const user = userEvent.setup()
    renderVault()
    await unlock(user)
    const tax = await screen.findByRole('article', { name: 'Tax return 2025' })
    const card = screen.getByRole('article', { name: 'Insurance card' })
    expect(within(within(card).getByRole('list', { name: 'Document status' })).getByText('Archived')).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'Restore Insurance card' })).toBeInTheDocument()

    const taxStatus = within(tax).getByRole('list', { name: 'Document status' })
    expect(within(taxStatus).queryByText('Favorite')).not.toBeInTheDocument()
    await user.click(within(tax).getByRole('button', { name: 'Favorite Tax return 2025' }))
    const live = await screen.findByText(VAULT_PAGE_ANNOUNCEMENTS.favorited)
    expect(live).toHaveAttribute('role', 'status')
    expect(live).toHaveAttribute('aria-live', 'polite')
    expect(within(taxStatus).getByText('Favorite')).toBeInTheDocument()
    expect(within(tax).getByRole('button', { name: 'Unfavorite Tax return 2025' })).toBeInTheDocument()

    await user.click(within(tax).getByRole('button', { name: 'Edit Tax return 2025' }))
    const editor = screen.getByRole('dialog', { name: 'Edit vault item' })
    const title = within(editor).getByRole('textbox', { name: /^Title/ })
    await user.clear(title)
    await user.type(title, 'Tax return 2025 signed')
    await user.click(within(editor).getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(live).toHaveTextContent(VAULT_PAGE_ANNOUNCEMENTS.updated))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(tax).toHaveAccessibleName('Tax return 2025 signed')
    for (const name of PROTECTED) expect(live).not.toHaveTextContent(name)

    await user.click(screen.getByRole('button', { name: 'Lock' }))
    await screen.findByLabelText('Account password')
    const regions = Array.from(
      document.querySelectorAll('[aria-live], [role="status"], [role="alert"], [role="log"]'),
    )
    expect(regions.map((region) => region.textContent)).toEqual(['Vault locked.'])
    for (const name of PROTECTED) {
      for (const region of regions) expect(region).not.toHaveTextContent(name)
      // innerHTML also covers attributes such as aria-label, title, and alt.
      expect(document.body.innerHTML).not.toContain(name)
    }
  })

  it('honors Reduced_Motion, keeps 44 px targets, and stays stacked from 320 to 1920 px', async () => {
    const media = mockMatchMedia(true)
    try {
      expect(window.matchMedia('(prefers-reduced-motion: reduce)').matches).toBe(true)
      const user = userEvent.setup()
      const { container } = renderVault()
      expectReducedMotion(container)
      expectTouchTargets(container)
      expect(container.querySelector('table')).toBeNull()
      expect(screen.getByRole('region', { name: 'Vault privacy check' })).toHaveClass('w-full', 'min-w-0')
      expect(screen.getByText('ana@example.com')).toHaveClass('break-all')

      await unlock(user)
      const tax = await screen.findByRole('article', { name: 'Tax return 2025' })
      await within(tax).findByRole('button', { name: 'Preview tax-page-1.pdf' })

      // jsdom has no layout engine and never evaluates Tailwind's media queries, so each width
      // checks the same DOM and classes. The unprefixed, mobile-first classes are what a 320 px
      // screen gets; wider screens only add sm:/md:/xl: columns on top of them.
      for (const width of VIEWPORTS) {
        setViewport(width)
        expect(window.innerWidth).toBe(width)
        expectReducedMotion(container)
        expectTouchTargets(container)
        expectStackedLayout(container)
      }

      await user.click(screen.getByRole('button', { name: 'Add document' }))
      const editor = screen.getByRole('dialog', { name: 'Add vault item' })
      expectReducedMotion(editor.parentElement as HTMLElement)
      expectTouchTargets(editor)
    } finally {
      setViewport(1024)
      media.restore()
    }
  })

  it('meets 4.5:1 contrast for every text and background token pair the Vault uses', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5)
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 2)
    for (const [text, background, where] of PAIRS) {
      expect(TOKENS[text], text).toMatch(/^#[0-9a-fA-F]{6}$/)
      expect(TOKENS[background], background).toMatch(/^#[0-9a-fA-F]{6}$/)
      expect(contrastRatio(TOKENS[text], TOKENS[background]), `${text} on ${background} (${where})`)
        .toBeGreaterThanOrEqual(4.5)
    }
  })
})
