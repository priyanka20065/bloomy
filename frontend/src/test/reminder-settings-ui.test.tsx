// Reminders_Screen UI (Requirements 2.4, 3.3–3.11, 4.1–4.5, 4.8, 27.7): the page renders inside the
// real AuthProvider with a seeded signed-in user; the browser Notification API and `fetch`
// (`PATCH /api/me/profile`) are stubbed.
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '../lib/auth'
import { DEVICE_REMINDER_KEY } from '../lib/reminders/device'
import { normalizePrefs, withChange } from '../lib/reminders/prefs'
import type { PermissionState } from '../lib/reminders/permission'
import { REMINDER_SETTINGS_COPY, ReminderSettings } from '../pages/ReminderSettings'
import {
  BLOCKED_TEXT,
  DEVICE_OFF_TEXT,
  DEVICE_ON_TEXT,
  PERMISSION_TEXT,
  TURN_OFF_LABEL,
  TURN_ON_LABEL,
  UNSUPPORTED_TEXT,
} from '../components/reminders/ReminderPermission'
import { PLANNER_TIME_ERROR, PLANNER_TIME_LABEL, SWITCH_OFF, SWITCH_ON, TYPE_LABEL } from '../components/reminders/ReminderTypeSwitches'

type BrowserState = Exclude<PermissionState, 'unsupported'>

/** Stubs `globalThis.Notification`; `requestPermission` resolves to `answer` and updates `permission`. */
function stubPermission(state: PermissionState, answer: BrowserState = 'granted') {
  if (state === 'unsupported') {
    vi.stubGlobal('Notification', undefined)
    return null
  }
  const stub = {
    permission: state as BrowserState,
    requestPermission: vi.fn(async () => {
      stub.permission = answer
      return answer
    }),
  }
  vi.stubGlobal('Notification', stub)
  return stub
}

interface Call {
  url: string
  method: string
  body: string
}
let calls: Call[] = []
/** Statuses for successive `PATCH /api/me/profile` responses; the last one repeats. */
let statuses: number[] = [200]

function stubFetch() {
  calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const body = String(init.body ?? '')
      calls.push({ url, method: init.method ?? 'GET', body })
      const status = statuses.length > 1 ? statuses.shift()! : statuses[0]
      if (status !== 200) return new Response(JSON.stringify({ error: 'nope' }), { status })
      const { notifications } = JSON.parse(body) as { notifications: unknown }
      const user = { id: 'u1', email: 'e@b.co', name: 'E', profile: { onboardingCompleted: true, notifications } }
      return new Response(JSON.stringify(user), { status: 200 })
    }),
  )
}

function signIn(notifications?: Record<string, unknown>) {
  localStorage.setItem('bloomly.token', 't')
  const profile = notifications === undefined ? { onboardingCompleted: true } : { onboardingCompleted: true, notifications }
  localStorage.setItem('bloomly.user', JSON.stringify({ id: 'u1', email: 'e@b.co', name: 'E', profile }))
}

function renderPage() {
  return render(
    <AuthProvider>
      <ReminderSettings />
    </AuthProvider>,
  )
}

const turnOn = () => screen.getByRole('button', { name: TURN_ON_LABEL })
const switchFor = (label: string) => screen.getByRole('switch', { name: label })

beforeEach(() => {
  localStorage.clear()
  statuses = [200]
  stubFetch()
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Reminders_Screen permission and Device_Reminder_Switch', () => {
  it.each<PermissionState>(['granted', 'denied', 'default', 'unsupported'])('shows plain-English text for %s', (state) => {
    stubPermission(state)
    signIn()
    renderPage()
    expect(screen.getByText(PERMISSION_TEXT[state])).toBeInTheDocument()
    expect(screen.getByText(REMINDER_SETTINGS_COPY.delivery)).toBeInTheDocument()
    expect(screen.getByText(DEVICE_OFF_TEXT)).toBeInTheDocument()
  })

  it('requests permission only on click while default; granted turns the switch on', async () => {
    const stub = stubPermission('default', 'granted')!
    signIn()
    renderPage()
    expect(stub.requestPermission).not.toHaveBeenCalled()
    fireEvent.click(turnOn())
    expect(await screen.findByRole('button', { name: TURN_OFF_LABEL })).toBeInTheDocument()
    expect(stub.requestPermission).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem(DEVICE_REMINDER_KEY)).toBe('true')
    expect(screen.getByText(DEVICE_ON_TEXT)).toBeInTheDocument()
    expect(screen.queryByText(BLOCKED_TEXT)).not.toBeInTheDocument()
  })

  it.each<BrowserState>(['denied', 'default'])('keeps the switch off with the blocked explanation when the request resolves %s', async (answer) => {
    const stub = stubPermission('default', answer)!
    signIn()
    renderPage()
    fireEvent.click(turnOn())
    expect(await screen.findByText(BLOCKED_TEXT)).toBeInTheDocument()
    expect(stub.requestPermission).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem(DEVICE_REMINDER_KEY)).not.toBe('true')
    expect(turnOn()).toBeEnabled()
    expect(screen.getByText(DEVICE_OFF_TEXT)).toBeInTheDocument()
    // No in-app substitute for a notification.
    expect(screen.queryAllByRole('alert')).toHaveLength(0)
  })

  it('turns on directly without a request when already granted, and turns off without touching permission', () => {
    const stub = stubPermission('granted')!
    signIn()
    renderPage()
    fireEvent.click(turnOn())
    expect(localStorage.getItem(DEVICE_REMINDER_KEY)).toBe('true')
    expect(screen.getByText(DEVICE_ON_TEXT)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: TURN_OFF_LABEL }))
    expect(localStorage.getItem(DEVICE_REMINDER_KEY)).toBe('false')
    expect(turnOn()).toBeInTheDocument()
    expect(stub.requestPermission).not.toHaveBeenCalled()
    expect(stub.permission).toBe('granted')
  })

  it('explains the browser settings when denied and never requests', () => {
    const stub = stubPermission('denied')!
    signIn()
    renderPage()
    const help = screen.getByText(BLOCKED_TEXT)
    expect(turnOn()).toHaveAttribute('aria-describedby', help.id)
    fireEvent.click(turnOn())
    expect(stub.requestPermission).not.toHaveBeenCalled()
    expect(localStorage.getItem(DEVICE_REMINDER_KEY)).not.toBe('true')
  })

  it('states the browser cannot show reminders and disables the control when unsupported', () => {
    stubPermission('unsupported')
    signIn()
    renderPage()
    const help = screen.getByText(UNSUPPORTED_TEXT)
    expect(turnOn()).toBeDisabled()
    expect(turnOn()).toHaveAttribute('aria-describedby', help.id)
  })
})

describe('Reminders_Screen Type_Switches and saving', () => {
  const seed = { water: true, sleep: false, medicines: true, appointments: false, plannerTime: '07:15', quietStart: '22:00', custom: 'keep' }

  it('shows six labelled switches with On/Off text and the stored planner time', () => {
    stubPermission('granted')
    signIn(seed)
    renderPage()
    const switches = screen.getAllByRole('switch')
    const labels = ['Appointments', 'Medicines', 'Planner', 'Water', 'Bedtime', 'Habits']
    expect(switches).toHaveLength(6)
    switches.forEach((s, i) => expect(s).toHaveAccessibleName(labels[i]))
    const expected: Record<string, boolean> = { Appointments: false, Medicines: true, Planner: false, Water: true, Bedtime: false, Habits: false }
    for (const [label, on] of Object.entries(expected)) {
      expect(switchFor(label)).toHaveAttribute('aria-checked', String(on))
      expect(switchFor(label)).toHaveTextContent(on ? SWITCH_ON : SWITCH_OFF)
    }
    expect(screen.getByLabelText(PLANNER_TIME_LABEL)).toHaveValue('07:15')
  })

  it('shows 08:00 when no planner time is stored', () => {
    stubPermission('granted')
    signIn()
    renderPage()
    expect(screen.getByLabelText(PLANNER_TIME_LABEL)).toHaveValue('08:00')
  })

  it('sends the complete withChange object and announces the save politely', async () => {
    stubPermission('granted')
    signIn(seed)
    renderPage()
    await act(async () => {
      fireEvent.click(switchFor(TYPE_LABEL.appointments))
    })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ url: '/api/me/profile', method: 'PATCH' })
    const sent = JSON.parse(calls[0].body) as { notifications: Record<string, unknown> }
    expect(Object.keys(sent)).toEqual(['notifications'])
    expect(sent.notifications).toEqual(withChange(normalizePrefs(seed), { appointments: true }))
    expect(sent.notifications).toMatchObject({ water: true, medicines: true, plannerTime: '07:15', quietStart: '22:00', custom: 'keep' })
    const status = await screen.findByText(REMINDER_SETTINGS_COPY.saved)
    expect(status).toHaveAttribute('role', 'status')
    expect(status).toHaveAttribute('aria-live', 'polite')
    expect(status.textContent).toBe('Reminder settings saved.')
    expect(switchFor(TYPE_LABEL.appointments)).toHaveAttribute('aria-checked', 'true')
  })

  it('keeps the choice after a failed save with a quiet message and retries the identical body', async () => {
    stubPermission('granted')
    statuses = [500, 200]
    signIn(seed)
    renderPage()
    await act(async () => {
      fireEvent.click(switchFor(TYPE_LABEL.habits))
    })
    const message = await screen.findByText(REMINDER_SETTINGS_COPY.saveError)
    expect(screen.queryAllByRole('alert')).toHaveLength(0)
    expect(switchFor(TYPE_LABEL.habits)).toHaveAttribute('aria-checked', 'true')
    expect(screen.queryByText(REMINDER_SETTINGS_COPY.saved)).not.toBeInTheDocument()
    const retry = within(message.parentElement!).getByRole('button', { name: REMINDER_SETTINGS_COPY.retry })
    await act(async () => {
      fireEvent.click(retry)
    })
    expect(calls).toHaveLength(2)
    expect(calls[1].body).toBe(calls[0].body)
    expect(await screen.findByText(REMINDER_SETTINGS_COPY.saved)).toBeInTheDocument()
    expect(screen.queryByText(REMINDER_SETTINGS_COPY.saveError)).not.toBeInTheDocument()
  })

  it('shows a linked error for an invalid planner time and sends nothing', () => {
    stubPermission('granted')
    signIn(seed)
    renderPage()
    const input = screen.getByLabelText(PLANNER_TIME_LABEL)
    fireEvent.change(input, { target: { value: '' } })
    const error = screen.getByText(PLANNER_TIME_ERROR)
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input.getAttribute('aria-describedby')?.split(' ')).toContain(error.id)
    expect(calls).toHaveLength(0)
  })
})
