import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { BUNNY_NAME_EMPTY_ERROR, BUNNY_NAME_TOO_LONG_ERROR } from '../lib/bunny/name'
import { ToastProvider } from '../components/ui/Toast'
import { NAME_SAVE_ERROR, NAME_SAVED, NameForm } from '../components/customization/NameForm'

const baseUser: User = { id: 'u1', email: 'a@b.c', name: 'Ana', profile: { onboardingCompleted: true } }

let status = 200
let bodies: Record<string, unknown>[] = []
const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input)
  if (init?.method !== 'PATCH' || url !== '/api/me/profile') throw new Error(`unexpected ${init?.method} ${url}`)
  const body = JSON.parse(String(init.body)) as Record<string, unknown>
  bodies.push(body)
  if (status !== 200) return new Response(JSON.stringify({ error: 'boom' }), { status })
  return new Response(JSON.stringify({ ...baseUser, profile: { ...baseUser.profile, ...body } }), { status: 200 })
})

function setup(profile: Record<string, unknown> = baseUser.profile ?? {}) {
  localStorage.setItem(TOKEN_KEY, 'test-token')
  localStorage.setItem(USER_KEY, JSON.stringify({ ...baseUser, profile }))
  render(
    <AuthProvider>
      <ToastProvider>
        <NameForm />
      </ToastProvider>
    </AuthProvider>,
  )
  return { input: screen.getByLabelText('Bunny name') as HTMLInputElement, ue: userEvent.setup() }
}

const storedName = () => (JSON.parse(localStorage.getItem(USER_KEY) ?? '{}') as User).profile?.bunnyName

describe('NameForm (9.9, 9.10, 9.11)', () => {
  beforeEach(() => {
    status = 200
    bodies = []
    vi.stubGlobal('fetch', fetchSpy)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    fetchSpy.mockClear()
  })

  it('prefills Bloom when bunnyName is unset and sets no maxLength (9.9)', () => {
    const { input } = setup()
    expect(input.value).toBe('Bloom')
    expect(input).not.toHaveAttribute('maxLength')
  })

  it('prefills the stored bunnyName', () => {
    const { input } = setup({ onboardingCompleted: true, bunnyName: 'Pip' })
    expect(input.value).toBe('Pip')
  })

  it.each([
    ['   ', BUNNY_NAME_EMPTY_ERROR],
    ['a'.repeat(31), BUNNY_NAME_TOO_LONG_ERROR],
  ])('shows an inline error for %j and sends no request (9.11)', async (typed, message) => {
    const { input, ue } = setup()
    await ue.clear(input)
    await ue.type(input, typed)
    await ue.click(screen.getByRole('button', { name: 'Save name' }))
    const err = screen.getByText(message)
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input.getAttribute('aria-describedby')).toBe(err.id)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('saves the trimmed name and toasts "Name saved" (9.10)', async () => {
    const { input, ue } = setup()
    await ue.clear(input)
    await ue.type(input, '  Mochi ')
    await ue.click(screen.getByRole('button', { name: 'Save name' }))
    expect(await screen.findByText(NAME_SAVED)).toBeInTheDocument()
    expect(bodies).toEqual([{ bunnyName: 'Mochi' }])
    expect(input.value).toBe('Mochi')
    expect(storedName()).toBe('Mochi')
  })

  it('shows an error toast and keeps the stored name when the save fails', async () => {
    status = 500
    const { input, ue } = setup({ onboardingCompleted: true, bunnyName: 'Pip' })
    await ue.clear(input)
    await ue.type(input, 'Mochi')
    await ue.click(screen.getByRole('button', { name: 'Save name' }))
    expect(await screen.findByText(NAME_SAVE_ERROR)).toBeInTheDocument()
    expect(bodies).toEqual([{ bunnyName: 'Mochi' }])
    expect(storedName()).toBe('Pip')
    expect(input.value).toBe('Mochi')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save name' })).toBeEnabled())
  })
})
