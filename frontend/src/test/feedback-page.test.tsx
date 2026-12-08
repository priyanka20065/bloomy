/** Send feedback page: submit, validation, failure keeps text, keyboard use, route and menu item. */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { ToastProvider } from '../components/ui/Toast'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { Feedback, FEEDBACK_COPY } from '../pages/Feedback'

const user: User = { id: 'u1', email: 'a@b.c', name: 'Ana', profile: { onboardingCompleted: true } }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const urlOf = (input: RequestInfo | URL) => (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)

type Handler = () => Response | Promise<Response>
let feedbackHandler: Handler
const fetchSpy = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
  const url = urlOf(input)
  if (url.startsWith('/api/feedback')) return feedbackHandler()
  return url.startsWith('/api/me') ? json(user) : json([])
})

const feedbackCalls = () => fetchSpy.mock.calls.filter(([input]) => urlOf(input).startsWith('/api/feedback'))

function renderPage() {
  return render(
    <ToastProvider>
      <Feedback />
    </ToastProvider>,
  )
}

beforeEach(() => {
  feedbackHandler = () => json({ id: 'f1' }, 201)
  vi.stubGlobal('fetch', fetchSpy)
})
afterEach(() => {
  vi.unstubAllGlobals()
  fetchSpy.mockClear()
  localStorage.clear()
})

describe('Feedback page', () => {
  it('sends rating and trimmed message, announces success and clears the form', async () => {
    const u = userEvent.setup()
    renderPage()
    await u.click(screen.getByRole('radio', { name: '4 stars' }))
    await u.type(screen.getByLabelText(FEEDBACK_COPY.messageLabel), '  Lovely app  ')
    await u.click(screen.getByRole('button', { name: 'Send' }))

    expect(await screen.findByText('Thank you. Your feedback was sent.')).toBeInTheDocument()
    const [input, init] = feedbackCalls()[0]
    expect(urlOf(input)).toBe('/api/feedback')
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toEqual({ rating: 4, message: 'Lovely app' })
    expect(screen.getByLabelText(FEEDBACK_COPY.messageLabel)).toHaveValue('')
    expect(screen.getByRole('radio', { name: '4 stars' })).not.toBeChecked()
    expect(screen.getByText('Thank you. Your feedback was sent.')).toHaveAttribute('role', 'status')
  })

  it('omits the rating when none is chosen', async () => {
    const u = userEvent.setup()
    renderPage()
    await u.type(screen.getByLabelText(FEEDBACK_COPY.messageLabel), 'Hello')
    await u.click(screen.getByRole('button', { name: 'Send' }))
    await screen.findByText(FEEDBACK_COPY.success)
    expect(JSON.parse(String(feedbackCalls()[0][1]?.body))).toEqual({ message: 'Hello' })
  })

  it('rejects a blank message with an error linked by aria-describedby and sends nothing', async () => {
    const u = userEvent.setup()
    renderPage()
    const box = screen.getByLabelText(FEEDBACK_COPY.messageLabel)
    await u.type(box, '   ')
    await u.click(screen.getByRole('button', { name: 'Send' }))

    const error = screen.getByText(FEEDBACK_COPY.empty)
    expect(box).toHaveAttribute('aria-invalid', 'true')
    expect(box.getAttribute('aria-describedby')?.split(' ')).toContain(error.id)
    expect(feedbackCalls()).toHaveLength(0)
    await u.type(box, 'x')
    expect(screen.queryByText(FEEDBACK_COPY.empty)).not.toBeInTheDocument()
  })

  it('shows the remaining count and caps the message at 2000 characters', () => {
    renderPage()
    const box = screen.getByLabelText(FEEDBACK_COPY.messageLabel)
    expect(box).toHaveAttribute('maxlength', '2000')
    expect(screen.getByText('2000 characters left')).toBeInTheDocument()
    fireEvent.change(box, { target: { value: 'a'.repeat(15) } })
    expect(screen.getByText('1985 characters left')).toBeInTheDocument()
  })

  it('keeps the text and rating and shows a Quiet_Error toast when sending fails', async () => {
    feedbackHandler = () => json({ error: 'boom' }, 500)
    const u = userEvent.setup()
    renderPage()
    await u.click(screen.getByRole('radio', { name: '2 stars' }))
    await u.type(screen.getByLabelText(FEEDBACK_COPY.messageLabel), 'Keep me')
    await u.click(screen.getByRole('button', { name: 'Send' }))

    expect(await screen.findByText(FEEDBACK_COPY.failure)).toBeInTheDocument()
    expect(screen.getByLabelText(FEEDBACK_COPY.messageLabel)).toHaveValue('Keep me')
    expect(screen.getByRole('radio', { name: '2 stars' })).toBeChecked()
    expect(screen.queryByText(FEEDBACK_COPY.success)).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled())
  })

  it('shows a rate-limit message on 429', async () => {
    feedbackHandler = () => json({ error: 'slow down' }, 429)
    const u = userEvent.setup()
    renderPage()
    await u.type(screen.getByLabelText(FEEDBACK_COPY.messageLabel), 'Again')
    await u.click(screen.getByRole('button', { name: 'Send' }))
    expect(await screen.findByText(FEEDBACK_COPY.rateLimited)).toBeInTheDocument()
    expect(screen.getByLabelText(FEEDBACK_COPY.messageLabel)).toHaveValue('Again')
  })

  it('works from the keyboard: arrow keys pick a star, Tab reaches the field and Send, Enter-free submit via button', async () => {
    const u = userEvent.setup()
    renderPage()
    const group = screen.getByRole('radiogroup')
    expect(within(group).getAllByRole('radio')).toHaveLength(5)
    await u.tab()
    expect(screen.getByRole('radio', { name: '1 star' })).toHaveFocus()
    await u.keyboard('{ArrowRight}{ArrowRight}')
    expect(screen.getByRole('radio', { name: '3 stars' })).toBeChecked()
    await u.tab() // Clear rating
    expect(screen.getByRole('button', { name: FEEDBACK_COPY.clearRating })).toHaveFocus()
    await u.tab()
    expect(screen.getByLabelText(FEEDBACK_COPY.messageLabel)).toHaveFocus()
    await u.keyboard('Via keyboard')
    await u.tab()
    const send = screen.getByRole('button', { name: 'Send' })
    expect(send).toHaveFocus()
    expect(send.className).toContain('min-h-11')
    expect(send.className).toContain('focus-visible:outline')
    await u.keyboard('{Enter}')
    expect(await screen.findByText(FEEDBACK_COPY.success)).toBeInTheDocument()
  })
})

describe('Feedback route and menu item', () => {
  function renderAt(route: string) {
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

  it('renders /settings/feedback with the header title and Go back to Home', async () => {
    renderAt('/settings/feedback')
    expect(await screen.findByRole('heading', { level: 1, name: 'Send feedback' }, { timeout: 10_000 })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Send feedback' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }))
    // Full-App lazy route under a loaded full suite: allow extra time (assertion unchanged).
    expect(await screen.findByRole('heading', { level: 1, name: 'Home' }, { timeout: 20_000 })).toBeInTheDocument()
  }, 30_000)

  it('the avatar menu has Send feedback next to Reminders and opens the page', async () => {
    renderAt('/health')
    expect(await screen.findByRole('heading', { level: 1, name: 'Health' }, { timeout: 10_000 })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Account menu' }))
    const items = within(screen.getByRole('menu')).getAllByRole('menuitem').map((i) => i.textContent?.replace(/^[a-z_]+(?=[A-Z])/, ''))
    expect(items).toEqual(['Redo onboarding', 'Reminders', 'Health profile', 'Send feedback', 'Log out'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Send feedback' }))
    expect(await screen.findByRole('heading', { level: 2, name: 'Send feedback' }, { timeout: 10_000 })).toBeInTheDocument()
  }, 20_000)
})
