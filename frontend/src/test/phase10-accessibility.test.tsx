/**
 * Phase 10 accessibility audit (task 17.5): keyboard, focus, labels, and live regions for the Reminders
 * screen, OfflineBanner, UpdatePrompt, LogoutConfirm, and the error fallbacks. jsdom has no layout engine,
 * so size and focus-ring checks read classes (same approach as phase9-accessibility.test.tsx).
 * Validates: Requirements 22.7, 22.8, 22.9
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppErrorBoundary, CHUNK_FALLBACK_COPY, ERROR_FALLBACK_COPY, RouteErrorBoundary } from '../components/app/ErrorBoundary'
import { LogoutConfirm } from '../components/offline/LogoutConfirm'
import { BACK_ONLINE_TEXT, OFFLINE_BANNER_TEXT, OfflineBanner } from '../components/offline/OfflineBanner'
import { UPDATE_PROMPT_COPY, UpdatePrompt } from '../components/offline/UpdatePrompt'
import {
  DEVICE_ON_TEXT, TURN_OFF_LABEL, TURN_ON_LABEL,
} from '../components/reminders/ReminderPermission'
import {
  PLANNER_TIME_ERROR, PLANNER_TIME_LABEL, TYPE_HINT, TYPE_LABEL,
} from '../components/reminders/ReminderTypeSwitches'
import { AuthProvider } from '../lib/auth'
import { resetConnectivityForTests } from '../lib/offline/connectivity'
import { REMINDER_TYPES } from '../lib/reminders/copy'
import { ReminderSettings } from '../pages/ReminderSettings'

// ---- helpers (class-based checks, as in phase9-accessibility.test.tsx) ----
const classesOf = (el: Element) => (el.getAttribute('class') ?? '').split(/\s+/)
const hasFocusIndicator = (el: Element) => {
  const c = classesOf(el)
  return c.includes('focus-visible:outline-2') || c.includes('focus-visible:ring-2')
}
const isTarget44 = (el: Element) => classesOf(el).includes('min-h-11')
const hasName = (el: HTMLElement) => {
  const labelled = el.getAttribute('aria-labelledby')
  if (labelled) return labelled.split(/\s+/).some((id) => (document.getElementById(id)?.textContent ?? '').trim() !== '')
  return (el.getAttribute('aria-label') ?? el.textContent ?? '').trim() !== ''
}
const describedBy = (el: HTMLElement) =>
  (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean).map((id) => document.getElementById(id))

/** Presses Tab until focus returns to where it began; returns every element visited. */
async function tabCycle(user: ReturnType<typeof userEvent.setup>, max = 40): Promise<Element[]> {
  const seen: Element[] = []
  for (let i = 0; i < max; i += 1) {
    await user.tab()
    const el = document.activeElement!
    if (seen.includes(el)) break
    seen.push(el)
  }
  return seen
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
})

// ---------------------------------------------------------------- Reminders screen
describe('Reminders screen accessibility', () => {
  const patches: string[] = []
  beforeEach(() => {
    patches.length = 0
    localStorage.clear()
    vi.stubGlobal('Notification', {
      permission: 'default',
      requestPermission: vi.fn(async () => 'granted'),
    })
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit = {}) => {
      patches.push(String(init.body ?? ''))
      const { notifications } = JSON.parse(String(init.body)) as { notifications: unknown }
      return new Response(JSON.stringify({ id: 'u1', email: 'e@b.co', name: 'E', profile: { onboardingCompleted: true, notifications } }), { status: 200 })
    }))
    localStorage.setItem('bloomly.token', 't')
    localStorage.setItem('bloomly.user', JSON.stringify({ id: 'u1', email: 'e@b.co', name: 'E', profile: { onboardingCompleted: true } }))
  })
  const renderPage = () => render(<AuthProvider><ReminderSettings /></AuthProvider>)

  it('reaches every control with Tab, in order, and each has an accessible name', async () => {
    const user = userEvent.setup()
    renderPage()
    const visited = await tabCycle(user)
    const turnOn = screen.getByRole('button', { name: TURN_ON_LABEL })
    const switches = screen.getAllByRole('switch')
    const time = screen.getByLabelText(PLANNER_TIME_LABEL)
    expect(switches).toHaveLength(REMINDER_TYPES.length)
    for (const control of [turnOn, ...switches, time]) {
      expect(visited).toContain(control)
      expect(hasName(control as HTMLElement) || (control as HTMLInputElement).labels?.length).toBeTruthy()
    }
    expect(visited.indexOf(turnOn)).toBeLessThan(visited.indexOf(switches[0]))
    expect(visited.indexOf(switches[switches.length - 1])).toBeLessThan(visited.indexOf(time))
    for (const type of REMINDER_TYPES) expect(screen.getByRole('switch', { name: TYPE_LABEL[type] })).toBeInTheDocument()
  })

  it('activates Turn on with Enter and a switch with Space', async () => {
    const user = userEvent.setup()
    renderPage()
    screen.getByRole('button', { name: TURN_ON_LABEL }).focus()
    await user.keyboard('{Enter}')
    expect(await screen.findByRole('button', { name: TURN_OFF_LABEL })).toBeInTheDocument()

    const water = screen.getByRole('switch', { name: TYPE_LABEL.water })
    const before = water.getAttribute('aria-checked')
    water.focus()
    await user.keyboard(' ')
    await waitFor(() => expect(patches.length).toBe(1))
    await waitFor(() => expect(screen.getByRole('switch', { name: TYPE_LABEL.water })).toHaveAttribute('aria-checked', before === 'true' ? 'false' : 'true'))
  })

  it('shows focus indicators and 44 px targets on primary controls', () => {
    renderPage()
    const controls = [screen.getByRole('button', { name: TURN_ON_LABEL }), ...screen.getAllByRole('switch')]
    for (const control of controls) {
      expect(hasFocusIndicator(control)).toBe(true)
      expect(isTarget44(control)).toBe(true)
    }
    expect(classesOf(screen.getByLabelText(PLANNER_TIME_LABEL))).toContain('focus-visible:outline-2')
  })

  it('links each switch to its hint and the time input to its hint and error', async () => {
    renderPage()
    for (const type of REMINDER_TYPES) {
      const sw = screen.getByRole('switch', { name: TYPE_LABEL[type] })
      expect(describedBy(sw).map((e) => e?.textContent)).toEqual([TYPE_HINT[type]])
    }
    const time = screen.getByLabelText(PLANNER_TIME_LABEL)
    expect(describedBy(time as HTMLElement)).toHaveLength(1)
    expect(describedBy(time as HTMLElement)[0]).not.toBeNull()
    fireEvent.change(time, { target: { value: '' } })
    const error = await screen.findByText(PLANNER_TIME_ERROR)
    expect(error).toHaveAttribute('role', 'alert')
    expect(time).toHaveAttribute('aria-invalid', 'true')
    expect(describedBy(time as HTMLElement)).toContain(error)
    expect(describedBy(time as HTMLElement).every(Boolean)).toBe(true)
  })

  it('announces permission and save state in polite live regions only', async () => {
    const user = userEvent.setup()
    const { container } = renderPage()
    expect(container.querySelector('[aria-live="assertive"]')).toBeNull()
    const status = screen.getByText('Reminders are off for this device.')
    expect(status).toHaveAttribute('role', 'status')
    expect(status).toHaveAttribute('aria-live', 'polite')
    await user.click(screen.getByRole('button', { name: TURN_ON_LABEL }))
    expect(await screen.findByText(DEVICE_ON_TEXT)).toHaveAttribute('aria-live', 'polite')
    await user.click(screen.getByRole('switch', { name: TYPE_LABEL.medicines }))
    const saved = await screen.findByText('Reminder settings saved.')
    expect(saved).toHaveAttribute('aria-live', 'polite')
    expect(container.querySelector('[aria-live="assertive"]')).toBeNull()
  })
})

// ---------------------------------------------------------------- OfflineBanner
describe('OfflineBanner accessibility', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    resetConnectivityForTests()
  })
  afterEach(() => {
    act(() => { window.dispatchEvent(new Event('online')) })
    vi.useRealTimers()
    resetConnectivityForTests()
  })

  it('keeps one polite status region mounted and announces offline and back-online text without assertive regions', () => {
    const { container } = render(<OfflineBanner />)
    const region = container.querySelector('[role="status"]')!
    expect(region).toHaveAttribute('aria-live', 'polite')
    expect(region).toHaveAttribute('aria-atomic', 'true')
    act(() => { window.dispatchEvent(new Event('offline')) })
    expect(container.querySelector('[role="status"]')).toBe(region)
    expect(within(region as HTMLElement).getByText(OFFLINE_BANNER_TEXT)).toBeInTheDocument()
    act(() => { window.dispatchEvent(new Event('online')) })
    expect(container.querySelector('[role="status"]')).toBe(region)
    expect(within(region as HTMLElement).getByText(BACK_ONLINE_TEXT)).toBeInTheDocument()
    expect(container.querySelector('[aria-live="assertive"], [role="alert"]')).toBeNull()
  })

  it('has no interactive controls, so it adds no tab stops', () => {
    act(() => { window.dispatchEvent(new Event('offline')) })
    const { container } = render(<OfflineBanner />)
    expect(container.querySelectorAll('button, a, input, [tabindex]')).toHaveLength(0)
  })
})

// ---------------------------------------------------------------- UpdatePrompt
describe('UpdatePrompt accessibility', () => {
  const available = () => vi.fn((cb: (a: boolean) => void) => { cb(true); return () => {} })

  it('announces politely, names Reload, and activates it with Enter and Space', async () => {
    const user = userEvent.setup()
    const apply = vi.fn()
    const { container } = render(<UpdatePrompt subscribe={available()} apply={apply} />)
    const region = container.querySelector('[role="status"]')!
    expect(region).toHaveAttribute('aria-live', 'polite')
    expect(container.querySelector('[aria-live="assertive"], [role="alert"]')).toBeNull()
    expect(within(region as HTMLElement).getByText(UPDATE_PROMPT_COPY.text)).toBeInTheDocument()

    const reload = screen.getByRole('button', { name: UPDATE_PROMPT_COPY.reload })
    await user.tab()
    expect(reload).toHaveFocus()
    await user.keyboard('{Enter}')
    await user.keyboard(' ')
    expect(apply).toHaveBeenCalledTimes(2)
  })

  it('shows a focus indicator and a 44 px target on Reload; keeps the empty live region mounted when no update waits', () => {
    const { container, unmount } = render(<UpdatePrompt subscribe={available()} apply={vi.fn()} />)
    const reload = screen.getByRole('button', { name: UPDATE_PROMPT_COPY.reload })
    expect(hasFocusIndicator(reload)).toBe(true)
    expect(isTarget44(reload)).toBe(true)
    expect(classesOf(reload)).toContain('min-w-11')
    unmount()
    const idle = render(<UpdatePrompt subscribe={(cb) => { cb(false); return () => {} }} apply={vi.fn()} />)
    const region = idle.container.querySelector('[role="status"]')!
    expect(region).toHaveAttribute('aria-live', 'polite')
    expect(region).toBeEmptyDOMElement()
    expect(container).toBeTruthy()
  })
})

// ---------------------------------------------------------------- LogoutConfirm
describe('LogoutConfirm dialog accessibility', () => {
  function Harness({ onConfirm = vi.fn() }: { onConfirm?: () => void }) {
    const [open, setOpen] = useState(false)
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>Log out</button>
        <LogoutConfirm count={2} open={open} onConfirm={onConfirm} onCancel={() => setOpen(false)} />
      </>
    )
  }

  it('is a named, described, modal alertdialog with labelled controls', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Log out' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Sign out and delete waiting logs?' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(dialog).toHaveAccessibleDescription(/2 logs are waiting to sync/)
    for (const name of ['Keep me signed in', 'Sign out and delete']) {
      expect(within(dialog).getByRole('button', { name })).toBeInTheDocument()
    }
  })

  it('moves focus in, contains Tab, closes on Escape, and restores focus to the opener', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const opener = screen.getByRole('button', { name: 'Log out' })
    await user.click(opener)
    const dialog = screen.getByRole('alertdialog')
    expect(screen.getByRole('button', { name: 'Keep me signed in' })).toHaveFocus()
    for (let i = 0; i < 5; i += 1) {
      await user.tab()
      expect(dialog.contains(document.activeElement)).toBe(true)
    }
    await user.tab({ shift: true })
    expect(dialog.contains(document.activeElement)).toBe(true)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it('activates confirm with Enter, with visible focus classes and 44 px targets', async () => {
    const user = userEvent.setup()
    const onConfirm = vi.fn()
    render(<Harness onConfirm={onConfirm} />)
    await user.click(screen.getByRole('button', { name: 'Log out' }))
    const dialog = screen.getByRole('alertdialog')
    for (const name of ['Keep me signed in', 'Sign out and delete']) {
      expect(hasFocusIndicator(within(dialog).getByRole('button', { name }))).toBe(true)
    }
    // CareDialog's action footer applies min-h-11/min-w-11 to every button it holds.
    const footer = dialog.querySelector('footer')!
    expect(classesOf(footer)).toEqual(expect.arrayContaining(['[&_button]:min-h-11', '[&_button]:min-w-11']))
    await user.tab()
    expect(screen.getByRole('button', { name: 'Sign out and delete' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('announces sign-out progress in a polite status region, with no assertive region', () => {
    render(<LogoutConfirm count={2} open pending onConfirm={vi.fn()} onCancel={vi.fn()} />)
    const dialog = screen.getByRole('alertdialog')
    const status = within(dialog).getByText('Signing out…')
    expect(status.closest('[role="status"]')).toHaveAttribute('aria-live', 'polite')
    expect(dialog.querySelector('[aria-live="assertive"]')).toBeNull()
  })
})

// ---------------------------------------------------------------- Error fallbacks
describe('Error fallback accessibility', () => {
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })
  afterEach(() => { vi.restoreAllMocks() })

  const Boom = ({ chunk = false }: { chunk?: boolean }): never => {
    throw chunk ? new Error('Failed to fetch dynamically imported module: /x.js') : new Error('boom')
  }

  it('AppErrorBoundary focuses its h1 on mount and names the section from it', () => {
    render(<AppErrorBoundary><Boom /></AppErrorBoundary>)
    const heading = screen.getByRole('heading', { level: 1, name: ERROR_FALLBACK_COPY.heading })
    expect(heading).toHaveFocus()
    expect(heading).toHaveAttribute('tabindex', '-1')
    expect(screen.getByRole('region', { name: ERROR_FALLBACK_COPY.heading })).toBeInTheDocument()
    expect(hasFocusIndicator(heading)).toBe(true)
  })

  it('RouteErrorBoundary focuses its h2 on mount', () => {
    render(<MemoryRouter><RouteErrorBoundary resetKey="/a"><Boom /></RouteErrorBoundary></MemoryRouter>)
    expect(screen.getByRole('heading', { level: 2, name: ERROR_FALLBACK_COPY.heading })).toHaveFocus()
  })

  it('chunk errors focus the heading, and Reload is keyboard-operable', async () => {
    const user = userEvent.setup()
    const onReload = vi.fn()
    render(<AppErrorBoundary onReload={onReload}><Boom chunk /></AppErrorBoundary>)
    expect(screen.getByRole('heading', { name: CHUNK_FALLBACK_COPY.heading })).toHaveFocus()
    await user.tab()
    const reload = screen.getByRole('button', { name: CHUNK_FALLBACK_COPY.reload })
    expect(reload).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(onReload).toHaveBeenCalledTimes(1)
  })

  it('Try again and Home controls are reachable by Tab, labelled, with focus indicators and 44 px targets', async () => {
    const user = userEvent.setup()
    render(<MemoryRouter><RouteErrorBoundary resetKey="/a"><Boom /></RouteErrorBoundary></MemoryRouter>)
    const retry = screen.getByRole('button', { name: ERROR_FALLBACK_COPY.tryAgain })
    const home = screen.getByRole('link', { name: ERROR_FALLBACK_COPY.home })
    await user.tab()
    expect(retry).toHaveFocus()
    await user.tab()
    expect(home).toHaveFocus()
    for (const control of [retry, home]) {
      expect(hasFocusIndicator(control)).toBe(true)
      expect(isTarget44(control)).toBe(true)
      expect(classesOf(control)).toContain('min-w-11')
    }
  })

  it('shows no assertive live region and no error details', () => {
    const { container } = render(<AppErrorBoundary><Boom /></AppErrorBoundary>)
    expect(container.querySelector('[aria-live="assertive"], [role="alert"]')).toBeNull()
    expect(container.textContent).not.toContain('boom')
  })
})
