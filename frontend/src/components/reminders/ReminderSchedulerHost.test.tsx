import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider, useAuth } from '../../lib/auth'
import type { ReminderSchedulerDeps } from '../../lib/reminders/scheduler'
import { ReminderSchedulerHost } from './ReminderSchedulerHost'

const { created } = vi.hoisted(() => ({
  created: [] as { deps: ReminderSchedulerDeps; start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }[],
}))

vi.mock('../../lib/reminders/scheduler', () => ({
  createReminderScheduler: (deps: ReminderSchedulerDeps) => {
    const s = { deps, start: vi.fn(), stop: vi.fn() }
    created.push(s)
    return { start: s.start, stop: s.stop, check: vi.fn(async () => {}), reload: vi.fn(async () => {}) }
  },
}))

function signIn(id: string, profile: Record<string, unknown> = { onboardingCompleted: true }) {
  localStorage.setItem('bloomly.token', 't')
  localStorage.setItem('bloomly.user', JSON.stringify({ id, email: 'e@b.co', name: 'E', profile }))
}

let auth: ReturnType<typeof useAuth> | null = null
function Probe() {
  auth = useAuth()
  return null
}

function renderHost() {
  return render(
    <AuthProvider>
      <Probe />
      <ReminderSchedulerHost />
    </AuthProvider>,
  )
}

beforeEach(() => {
  created.length = 0
  localStorage.clear()
})
afterEach(() => {
  vi.unstubAllGlobals()
  auth = null
})

describe('ReminderSchedulerHost', () => {
  it('does not start a scheduler when signed out', () => {
    const { container } = renderHost()
    expect(created).toHaveLength(0)
    expect(container.innerHTML).toBe('')
  })

  it('starts for a signed-in user with fresh profile getters and stops on unmount', () => {
    const waterReminders = { enabled: true, everyMin: 60, from: '09:00', to: '21:00' }
    signIn('u1', { onboardingCompleted: true, waterReminders, notifications: { water: false } })
    const { container, unmount } = renderHost()
    expect(container.innerHTML).toBe('')
    expect(created).toHaveLength(1)
    const [s] = created
    expect(s.start).toHaveBeenCalledTimes(1)
    expect(s.deps.prefs().water).toBe(false)
    expect(s.deps.profile()?.waterReminders).toEqual(waterReminders)
    expect(typeof s.deps.gate().deviceOn).toBe('boolean')
    unmount()
    expect(s.stop).toHaveBeenCalledTimes(1)
  })

  it('reads prefs from the raw stored notifications and picks up saved changes without restarting', async () => {
    const notifications = { appointments: true, planner: true, habits: true, plannerTime: '07:15' }
    signIn('u1', { onboardingCompleted: true, notifications })
    renderHost()
    expect(created).toHaveLength(1)
    const [s] = created
    expect(s.deps.prefs()).toMatchObject(notifications)
    const user = {
      id: 'u1',
      email: 'e@b.co',
      name: 'E',
      profile: { onboardingCompleted: true, notifications: { ...notifications, planner: false, plannerTime: '06:30' } },
    }
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(user), { status: 200 })))
    await act(async () => {
      await auth!.patchProfile({ notifications: user.profile.notifications })
    })
    expect(s.deps.prefs()).toMatchObject({ appointments: true, planner: false, habits: true, plannerTime: '06:30' })
    expect(created).toHaveLength(1)
    expect(s.stop).not.toHaveBeenCalled()
  })

  it('restarts when the user changes and stops on sign-out', async () => {
    signIn('u1')
    renderHost()
    expect(created).toHaveLength(1)
    const user = { id: 'u2', email: 'f@b.co', name: 'F', profile: { onboardingCompleted: true } }
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ token: 't2', user }), { status: 200 })))
    await act(async () => {
      await auth!.login('f@b.co', 'pw')
    })
    expect(created[0].stop).toHaveBeenCalledTimes(1)
    expect(created).toHaveLength(2)
    expect(created[1].start).toHaveBeenCalledTimes(1)
    act(() => auth!.logout())
    expect(created[1].stop).toHaveBeenCalledTimes(1)
    expect(created).toHaveLength(2)
  })
})
