import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { ITEM_CATALOG, type ItemCategory } from '../lib/bunny/catalog'
import { ToastProvider } from '../components/ui/Toast'
import { ItemGroup } from '../components/customization/ItemGroup'
import { useLookEditor } from '../components/customization/useLookEditor'

const user: User = {
  id: 'u1',
  email: 'a@b.c',
  name: 'Ana',
  profile: { onboardingCompleted: true, bunnyUnlocked: [], bunnyHat: 'none', bunnyWaterGoalDays: 3 },
}

const patches: Array<Record<string, unknown>> = []
const fetchSpy = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
  const method = init?.method ?? 'GET'
  if (method !== 'PATCH' || String(input) !== '/api/me/profile') return Promise.reject(new Error(`unexpected ${method} ${input}`))
  const body = JSON.parse(String(init?.body)) as Record<string, unknown>
  patches.push(body)
  return Promise.resolve(new Response(JSON.stringify({ ...user, profile: { ...user.profile, ...body } }), { status: 200 }))
})

function Harness({ category }: { category: ItemCategory }) {
  const editor = useLookEditor()
  return <ItemGroup category={category} editor={editor} />
}

const renderGroup = (category: ItemCategory) =>
  render(
    <AuthProvider>
      <ToastProvider>
        <Harness category={category} />
      </ToastProvider>
    </AuthProvider>,
  )

describe('ItemGroup (9.3 to 9.6, 9.12, 11.8)', () => {
  beforeEach(() => {
    patches.length = 0
    vi.stubGlobal('fetch', fetchSpy)
    localStorage.setItem(TOKEN_KEY, 'test-token')
    localStorage.setItem(USER_KEY, JSON.stringify(user))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    fetchSpy.mockClear()
  })

  it('renders every item of the category with a swatch, inside a labelled radio group', () => {
    renderGroup('hat')
    expect(screen.getByRole('heading', { level: 2, name: 'Hat' })).toBeInTheDocument()
    const group = screen.getByRole('radiogroup', { name: 'Hat' })
    const radios = within(group).getAllByRole('radio')
    const hats = ITEM_CATALOG.filter((i) => i.category === 'hat')
    expect(radios).toHaveLength(hats.length)
    expect(hats.map((h) => within(group).getByRole('radio', { name: h.label }))).toHaveLength(hats.length)
    expect(group.querySelectorAll('svg[data-swatch]')).toHaveLength(hats.length)
  })

  it('marks the selected item with aria-checked and the selected style together (9.12)', () => {
    renderGroup('hat')
    const none = screen.getByRole('radio', { name: 'No hat' })
    expect(none).toHaveAttribute('aria-checked', 'true')
    expect(none).toHaveClass('border-primary', 'bg-primary-fixed')
    const checked = screen.getAllByRole('radio').filter((r) => r.getAttribute('aria-checked') === 'true')
    expect(checked).toEqual([none])
  })

  it('shows locked items as aria-disabled with the rule and progress as their description (9.5)', () => {
    renderGroup('hat')
    const sun = screen.getByRole('radio', { name: 'Sun hat' })
    expect(sun).toHaveAttribute('aria-disabled', 'true')
    expect(sun).toHaveAttribute('aria-checked', 'false')
    expect(sun).toHaveAccessibleDescription(/Reach your water goal on 7 days.*3 of 7 days/)
    expect(sun).toHaveClass('border-dashed')
  })

  it('keeps the selection and writes the rule to the live note when a locked item is activated (9.6)', async () => {
    renderGroup('hat')
    const sun = screen.getByRole('radio', { name: 'Sun hat' })
    await userEvent.click(sun)
    expect(sun).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByRole('radio', { name: 'No hat' })).toHaveAttribute('aria-checked', 'true')
    const note = screen.getByText('Sun hat is locked. Reach your water goal on 7 days (3 of 7 days).')
    expect(note).toHaveAttribute('aria-live', 'polite')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('selects a starter item and saves it', async () => {
    renderGroup('accessory')
    await userEvent.click(screen.getByRole('radio', { name: 'Glasses' }))
    expect(screen.getByRole('radio', { name: 'Glasses' })).toHaveAttribute('aria-checked', 'true')
    await waitFor(() => expect(patches).toEqual([{ bunnyAccessory: 'glasses' }]))
  })

  it('has one tab stop, moves focus with arrow keys and activates with Enter and Space (11.8)', async () => {
    renderGroup('accessory')
    await userEvent.tab()
    const none = screen.getByRole('radio', { name: 'No accessory' })
    expect(none).toHaveFocus()
    expect(screen.getAllByRole('radio').filter((r) => r.tabIndex === 0)).toEqual([none])
    await userEvent.keyboard('{ArrowRight}')
    expect(screen.getByRole('radio', { name: 'Glasses' })).toHaveFocus()
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}')
    expect(screen.getByRole('radio', { name: 'Picnic basket' })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    expect(screen.getByText(/Picnic basket is locked\. Log 25 meals \(0 of 25 meals\)\./)).toBeInTheDocument()
    await userEvent.keyboard('{Home}{ArrowDown}{ArrowDown} ')
    expect(screen.getByRole('radio', { name: 'Scarf' })).toHaveAttribute('aria-checked', 'true')
    await waitFor(() => expect(patches).toEqual([{ bunnyAccessory: 'scarf' }]))
  })
})
