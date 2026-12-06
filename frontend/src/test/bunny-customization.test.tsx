/**
 * Customization_Screen page-level tests (Requirements 9.1 to 9.12, 10.1 to 10.5, 11.8, 11.9, 12.2, 12.3).
 * The focused component suites (bunny-item-group, bunny-name-form, bunny-gallery, bunny-look-editor) cover
 * the parts in isolation; this file checks that the page wires them to one preview.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import twConfig from '../../tailwind.config.js?raw'
import { App } from '../App'
import { GALLERY_REACTION_MS } from '../components/customization/AnimationGallery'
import { LOOK_SAVE_ERROR } from '../components/customization/useLookEditor'
import { ToastProvider } from '../components/ui/Toast'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { BUNNY_LINES } from '../lib/bunny/lines'
import { BUNNY_NAME_EMPTY_ERROR, BUNNY_NAME_TOO_LONG_ERROR } from '../lib/bunny/name'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { BUNNY_STATES, STATE_LABEL } from '../lib/bunny/states'
import { CharacterCustomization } from '../pages/CharacterCustomization'
import { mockMatchMedia, type ControlledMediaQueryList } from './media'

const ROUTE = '/buddy/character-customization'
const baseProfile = { onboardingCompleted: true, bunnyUnlocked: ['hat:party hat'], bunnyActiveDays: 1 }
const user: User = { id: 'u1', email: 'a@b.c', name: 'Ana', profile: baseProfile }

// A small in-memory server: GET /api/me, GET /api/records/* (empty), PATCH /api/me/profile (merge or 500).
let serverProfile: Record<string, unknown> = {}
let patchStatus = 200
let patches: Array<Record<string, unknown>> = []
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input)
  const method = init?.method ?? 'GET'
  if (method === 'GET' && url === '/api/me') return json({ ...user, profile: serverProfile })
  if (method === 'GET' && url.startsWith('/api/records/')) return json([])
  if (method === 'PATCH' && url === '/api/me/profile') {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>
    patches.push(body)
    if (patchStatus !== 200) return json({ error: 'boom' }, patchStatus)
    serverProfile = { ...serverProfile, ...body }
    return json({ ...user, profile: serverProfile })
  }
  throw new Error(`unexpected ${method} ${url}`)
})

function signIn(profile: Record<string, unknown>) {
  serverProfile = { ...profile }
  localStorage.setItem(TOKEN_KEY, 'test-token')
  localStorage.setItem(USER_KEY, JSON.stringify({ ...user, profile }))
}

/** Renders the page directly inside the app providers (no AppLayout, so no Unlock_Engine requests). */
function renderPage(profile: Record<string, unknown> = baseProfile) {
  signIn(profile)
  const bus = createReactionBus()
  render(
    <MemoryRouter initialEntries={[ROUTE]}>
      <AuthProvider>
        <ToastProvider>
          <BunnyBusProvider bus={bus}>
            <CharacterCustomization />
          </BunnyBusProvider>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
  return { bus, ...preview() }
}

function preview() {
  const region = screen.getByRole('region', { name: 'Preview' })
  const root = region.querySelector<HTMLElement>('.bn-root')
  if (!root) throw new Error('no preview bunny')
  return { region, root, img: within(region).getByRole('img') }
}

const layer = (root: HTMLElement, id: string) => root.querySelector(`[data-item="${id}"]`)
const radio = (name: string) => screen.getByRole('radio', { name })

describe('Customization_Screen route (9.1)', () => {
  beforeEach(() => vi.stubGlobal('fetch', fetchSpy))
  afterEach(() => {
    vi.unstubAllGlobals()
    fetchSpy.mockClear()
    patches = []
  })

  it('renders the screen at /buddy/character-customization, and other Buddy slugs reach their own Phase 9 pages', async () => {
    signIn(baseProfile)
    const app = (entry: string | { pathname: string; state: unknown }) =>
      render(
        <MemoryRouter initialEntries={[entry]}>
          <AuthProvider>
            <ToastProvider>
              <BunnyBusProvider bus={createReactionBus()}>
                <App />
              </BunnyBusProvider>
            </ToastProvider>
          </AuthProvider>
        </MemoryRouter>,
      )
    // The first render of a page load goes through the splash; Skip continues to the requested route.
    const first = app({ pathname: '/splash', state: { from: ROUTE } })
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Character Customization' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Go back' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Dress up Bloom' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Preview' })).toBeInTheDocument()
    expect(screen.queryByText('This space is blooming soon')).not.toBeInTheDocument()
    first.unmount()

    // Phase 9 (task 4.15) gave Voice Assistant a concrete route; it no longer falls through to the placeholder.
    app('/buddy/voice-assistant')
    expect(await screen.findByRole('heading', { level: 2, name: 'Voice Assistant' })).toBeInTheDocument()
    expect(screen.queryByText('This space is blooming soon')).not.toBeInTheDocument()
  })
})

describe('Customization_Screen (9.2 to 9.12, 10, 11.8, 12)', () => {
  let mql: ControlledMediaQueryList | null = null
  beforeEach(() => {
    patchStatus = 200
    patches = []
    vi.stubGlobal('fetch', fetchSpy)
  })
  afterEach(() => {
    mql?.restore()
    mql = null
    vi.useRealTimers()
    vi.unstubAllGlobals()
    fetchSpy.mockClear()
  })

  it('shows a large interactive preview of the saved look (9.2)', () => {
    const { region, root, img } = renderPage({ ...baseProfile, bunnyHat: 'party hat', bunnyAccessory: 'scarf' })
    expect(img).toHaveAccessibleName('Bloom the bunny, feeling happy')
    expect(root).toHaveClass('w-full', 'max-w-[320px]')
    expect(within(region).getByRole('button', { name: 'Bloom the bunny, feeling happy' })).toBeInTheDocument()
    expect(layer(root, 'hat:party hat')).not.toBeNull()
    expect(layer(root, 'accessory:scarf')).not.toBeNull()
    expect(layer(root, 'background:garden')).not.toBeNull()
  })

  it('has 5 item groups in order, each item with its name and a swatch (9.3, 9.4)', () => {
    renderPage()
    const groups = screen.getAllByRole('radiogroup')
    expect(groups.map((g) => g.getAttribute('aria-labelledby') && document.getElementById(g.getAttribute('aria-labelledby')!)?.textContent)).toEqual([
      'Outfit',
      'Bow',
      'Hat',
      'Accessory',
      'Background',
    ])
    for (const name of ['Outfit', 'Bow', 'Hat', 'Accessory', 'Background']) {
      expect(screen.getByRole('heading', { level: 2, name })).toBeInTheDocument()
    }
    const radios = screen.getAllByRole('radio')
    expect(radios).toHaveLength(31)
    for (const r of radios) {
      expect(r.querySelector('svg[data-swatch]')).not.toBeNull()
      expect(r).toHaveAccessibleName()
    }
  })

  it('shows a locked item with the lock, rule and progress, and keeps the selection when it is activated (9.5, 9.6)', () => {
    const { root } = renderPage()
    const cap = radio('Sleep cap')
    expect(cap).toHaveAttribute('aria-disabled', 'true')
    expect(cap).toHaveTextContent('lock')
    expect(cap).toHaveAccessibleDescription('Open Bloomly on 7 different days 1 of 7 days')

    fireEvent.click(cap)
    expect(cap).toHaveAttribute('aria-checked', 'false')
    expect(radio('No hat')).toHaveAttribute('aria-checked', 'true')
    expect(layer(root, 'hat:sleep cap')).toBeNull()
    expect(screen.getByText('Sleep cap is locked. Open Bloomly on 7 different days (1 of 7 days).')).toHaveAttribute(
      'aria-live',
      'polite',
    )
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('updates the preview synchronously when an item is selected and saves it (9.7)', async () => {
    const { root } = renderPage()
    expect(layer(root, 'hat:party hat')).toBeNull()
    fireEvent.click(radio('Party hat'))
    // No await: the preview layer and the radio state change in the same render as the click.
    expect(layer(root, 'hat:party hat')).not.toBeNull()
    expect(radio('Party hat')).toHaveAttribute('aria-checked', 'true')
    await waitFor(() => expect(patches).toEqual([{ bunnyHat: 'party hat' }]))
    await waitFor(() => expect(radio('Party hat')).toHaveTextContent('Selected'))
    expect(layer(root, 'hat:party hat')).not.toBeNull()
  })

  it('restores the saved selection in the radios and the preview and toasts when the save fails (9.8)', async () => {
    patchStatus = 500
    const { root } = renderPage()
    fireEvent.click(radio('Clouds'))
    expect(layer(root, 'background:clouds')).not.toBeNull()
    expect(layer(root, 'background:garden')).toBeNull()

    expect(await screen.findByText(LOOK_SAVE_ERROR)).toBeInTheDocument()
    expect(patches).toEqual([{ bunnyBackground: 'clouds' }])
    expect(radio('Garden')).toHaveAttribute('aria-checked', 'true')
    expect(radio('Clouds')).toHaveAttribute('aria-checked', 'false')
    expect(layer(root, 'background:garden')).not.toBeNull()
    expect(layer(root, 'background:clouds')).toBeNull()
  })

  it('marks exactly one item per group, with aria-checked and the selected style together (9.12)', () => {
    renderPage({ ...baseProfile, bunnyOutfit: 'hoodie', bunnyBackground: 'blossom' })
    for (const group of screen.getAllByRole('radiogroup')) {
      const radios = within(group).getAllByRole('radio')
      const checked = radios.filter((r) => r.getAttribute('aria-checked') === 'true')
      expect(checked).toHaveLength(1)
      for (const r of radios) {
        const styled = r.classList.contains('border-primary') && r.classList.contains('bg-primary-fixed')
        expect(styled).toBe(r.getAttribute('aria-checked') === 'true')
      }
    }
    expect(radio('Hoodie')).toHaveAttribute('aria-checked', 'true')
    expect(radio('Blossom')).toHaveAttribute('aria-checked', 'true')
  })

  it('prefills the name field with Bloom and saves the trimmed name (9.9, 9.10)', async () => {
    renderPage()
    const input = screen.getByLabelText('Bunny name') as HTMLInputElement
    expect(input.value).toBe('Bloom')
    const ue = userEvent.setup()
    await ue.clear(input)
    await ue.type(input, '  Mochi  ')
    await ue.click(screen.getByRole('button', { name: 'Save name' }))
    await waitFor(() => expect(patches).toEqual([{ bunnyName: 'Mochi' }]))
    // The page title and the preview follow the saved name.
    expect(await screen.findByRole('heading', { name: 'Dress up Mochi' })).toBeInTheDocument()
    expect(preview().img).toHaveAccessibleName('Mochi the bunny, feeling happy')
  })

  it.each([
    ['', BUNNY_NAME_EMPTY_ERROR],
    ['a'.repeat(31), BUNNY_NAME_TOO_LONG_ERROR],
  ])('shows an inline error for %j and sends no request (9.11)', async (typed, message) => {
    renderPage({ ...baseProfile, bunnyName: 'Pip' })
    const input = screen.getByLabelText('Bunny name')
    const ue = userEvent.setup()
    await ue.clear(input)
    if (typed) await ue.type(input, typed)
    await ue.click(screen.getByRole('button', { name: 'Save name' }))
    expect(screen.getByText(message)).toBeInTheDocument()
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(screen.getByRole('heading', { name: 'Dress up Pip' })).toBeInTheDocument()
  })

  it('lists the 12 states, then Walk and Jump (10.1)', () => {
    renderPage()
    const group = screen.getByRole('group', { name: 'Animation gallery' })
    const names = within(group)
      .getAllByRole('button')
      .map((b) => b.textContent?.replace(/^(directions_walk|arrow_upward)/, ''))
    expect(names).toEqual([...BUNNY_STATES.map((s) => STATE_LABEL[s]), 'Walk', 'Jump'])
  })

  it('plays a gallery state on the preview with a line, then returns to ambient after 4000 ms (10.2, 10.5)', () => {
    vi.useFakeTimers()
    const { root, img, bus } = renderPage()
    const ambient = root.getAttribute('data-state')
    expect(ambient).toBe(bus.getSnapshot().state)
    expect(screen.queryByTestId('bunny-bubble')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Drinking' }))
    expect(root).toHaveAttribute('data-state', 'drinking')
    expect(img).toHaveAccessibleName('Bloom the bunny, drinking water')
    const bubble = within(root).getByTestId('bunny-bubble')
    expect(BUNNY_LINES.drinking).toContain(bubble.textContent)

    act(() => {
      vi.advanceTimersByTime(GALLERY_REACTION_MS)
    })
    expect(root).toHaveAttribute('data-state', ambient)
    expect(screen.queryByTestId('bunny-bubble')).not.toBeInTheDocument()
    expect(bus.getSnapshot().source).toBe('ambient')
  })

  it('plays Walk and Jump on the preview (10.3)', () => {
    mql = mockMatchMedia(false)
    const { root } = renderPage()
    expect(root).not.toHaveAttribute('data-loco')
    fireEvent.click(screen.getByRole('button', { name: /Walk/ }))
    expect(root).toHaveAttribute('data-loco', 'walk')
    fireEvent.click(screen.getByRole('button', { name: /Jump/ }))
    expect(root).toHaveAttribute('data-loco', 'jump')
    expect(screen.queryByText(/Motion is reduced/)).not.toBeInTheDocument()
  })

  it('under reduced motion shows the note, a still pose and no locomotion (10.4)', () => {
    mql = mockMatchMedia(true)
    const { root } = renderPage()
    expect(screen.getByText('Motion is reduced by your device setting, so Bloom shows a still pose.')).toBeInTheDocument()
    expect(root).toHaveAttribute('data-motion', 'reduced')
    fireEvent.click(screen.getByRole('button', { name: /Walk/ }))
    fireEvent.click(screen.getByRole('button', { name: /Jump/ }))
    expect(root).not.toHaveAttribute('data-loco')
    fireEvent.click(screen.getByRole('button', { name: 'Celebrating' }))
    expect(root).toHaveAttribute('data-state', 'celebrating')
    expect(root).not.toHaveAttribute('data-loco')
  })

  it('reaches every control with Tab and every item with Tab plus arrow keys (11.8)', async () => {
    const { region } = renderPage()
    const ue = userEvent.setup()
    const visited: Element[] = []
    for (let i = 0; i < 40; i++) {
      await ue.tab()
      const el = document.activeElement
      if (!el || el === document.body || visited.includes(el)) break
      visited.push(el)
    }
    const groups = screen.getAllByRole('radiogroup')
    const gallery = within(screen.getByRole('group', { name: 'Animation gallery' })).getAllByRole('button')
    const expected = [
      within(region).getByRole('button', { name: /the bunny/ }),
      screen.getByLabelText('Bunny name'),
      screen.getByRole('button', { name: 'Save name' }),
      ...groups.map((g) => within(g).getAllByRole('radio').find((r) => r.getAttribute('aria-checked') === 'true')!),
      ...gallery,
    ]
    expect(visited).toEqual(expected)

    // Inside each radio group the arrow keys reach every item, locked ones included.
    for (const g of groups) {
      const radios = within(g).getAllByRole('radio')
      act(() => radios[0].focus())
      for (let i = 1; i < radios.length; i++) {
        await ue.keyboard('{ArrowRight}')
        expect(radios[i]).toHaveFocus()
      }
    }
    // ~25 Tab presses plus every arrow key through userEvent; slow under full-suite load.
  }, 20_000)

  it('stacks the preview above the groups and places them side by side from lg (12.2, 12.3)', () => {
    const { region } = renderPage()
    const grid = region.parentElement!
    expect(grid).toHaveClass('grid', 'grid-cols-1', 'lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]')
    expect(region).toHaveClass('min-w-0', 'lg:sticky', 'lg:top-24')
    const [first, second] = Array.from(grid.children)
    expect(first).toBe(region)
    expect(second).toHaveClass('min-w-0')
    expect(within(second as HTMLElement).getAllByRole('radiogroup')).toHaveLength(5)
    expect(within(second as HTMLElement).getByRole('group', { name: 'Animation gallery' })).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------------------------
// Contrast (11.9): WCAG 2.x ratio for every text and background token pair used on the screen.
// ---------------------------------------------------------------------------------------------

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

/** [text token, background token, where it appears]. */
const PAIRS: Array<[string, string, string]> = [
  ['on-surface', 'surface', 'page title'],
  ['on-surface-variant', 'surface', 'page intro'],
  ['on-surface', 'surface-container-lowest', 'card headings, item labels, name label and field'],
  ['on-surface-variant', 'surface-container-lowest', 'item status, live notes, gallery note, chips, speech bubble'],
  ['on-surface', 'surface-container-low', 'locked item label'],
  ['on-surface-variant', 'surface-container-low', 'locked item rule and progress'],
  ['on-surface', 'primary-fixed', 'selected item label, playing gallery chip'],
  ['on-surface-variant', 'primary-fixed', 'selected item status'],
  ['primary', 'primary-fixed', 'selected check icon and rose chip accent'],
  ['on-primary', 'primary', 'Save name button'],
  ['error', 'surface-container-lowest', 'inline name error'],
  ['on-error-container', 'error-container', 'error toast'],
  ['inverse-on-surface', 'inverse-surface', 'info toast'],
]

describe('Customization_Screen contrast (11.9)', () => {
  it('knows the WCAG reference ratios', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5)
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 2)
  })

  it.each(PAIRS)('%s on %s (%s) is at least 4.5:1', (text, bg) => {
    expect(TOKENS[text], text).toMatch(/^#[0-9a-fA-F]{6}$/)
    expect(TOKENS[bg], bg).toMatch(/^#[0-9a-fA-F]{6}$/)
    expect(contrastRatio(TOKENS[text], TOKENS[bg])).toBeGreaterThanOrEqual(4.5)
  })

  it('uses only those text colors on the screen and never fades text', () => {
    renderPage()
    const used = new Set<string>()
    for (const el of Array.from(document.querySelectorAll('[class]'))) {
      for (const cls of Array.from(el.classList)) {
        const m = /^text-([a-z][\w-]*)$/.exec(cls)
        if (m && m[1] in TOKENS) used.add(m[1])
      }
      // Reduced opacity is allowed only on swatches and decoration, never on elements that hold text directly.
      if (el.classList.contains('opacity-50')) expect(el).toHaveAttribute('data-swatch-wrap')
    }
    const allowed = new Set(PAIRS.map(([t]) => t))
    expect([...used].filter((t) => !allowed.has(t))).toEqual([])
    expect(used.has('outline')).toBe(false)
  })
})
