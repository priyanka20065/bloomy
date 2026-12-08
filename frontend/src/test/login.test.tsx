import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import { AuthProvider } from '../lib/auth'
import { Login } from '../pages/Login'

function setup() {
  render(
    <MemoryRouter initialEntries={['/login']}>
      <AuthProvider>
        <Login />
      </AuthProvider>
    </MemoryRouter>,
  )
}

describe('Login', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('shows validation errors and does not call the API', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    setup()
    await userEvent.type(screen.getByLabelText('Email'), 'nope')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(screen.getByText(/does not look right/)).toBeInTheDocument()
    expect(screen.getByText(/enter your password/)).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('calls the login API on valid submit', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ token: 't', user: { id: '1', email: 'a@b.co', name: 'A', profile: null } }), {
        status: 200,
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    setup()
    await userEvent.type(screen.getByLabelText('Email'), 'a@b.co')
    await userEvent.type(screen.getByLabelText('Password'), 'password1')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    // The page first checks /api/health (server wake-up), then sends the credentials exactly once.
    const loginCalls = () => fetchMock.mock.calls.filter(([u]) => u === '/api/auth/login')
    await waitFor(() => expect(loginCalls()).toHaveLength(1))
    const [url, init] = loginCalls()[0]
    expect(url).toBe('/api/auth/login')
    expect(JSON.parse(init.body)).toEqual({ email: 'a@b.co', password: 'password1' })
    await waitFor(() => expect(localStorage.getItem('bloomly.token')).toBe('t'))
  })
})
