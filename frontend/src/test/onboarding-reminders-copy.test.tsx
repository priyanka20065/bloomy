import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StepBody } from '../components/onboarding/OnboardingSteps'
import { draftFromProfile, payloadForStep, type Draft } from '../lib/onboarding'
import type { BloomlyProfile } from '../lib/profile'

// Phase 10 task 8.5: onboarding step 8 copy and controls (Requirements 2.6, 4.6, 10.5).

const requestPermission = vi.fn(async () => 'granted' as NotificationPermission)

function Harness({ onDraft }: { onDraft: (d: Draft) => void }) {
  const [draft, setDraft] = useState<Draft>(() => draftFromProfile({ goals: [] } as BloomlyProfile))
  const set = (patch: Partial<Draft>) =>
    setDraft((d) => {
      const next = { ...d, ...patch }
      onDraft(next)
      return next
    })
  return <StepBody step={8} draft={draft} errors={{}} set={set} userName="Test" />
}

beforeEach(() => {
  requestPermission.mockClear()
  vi.stubGlobal('Notification', Object.assign(function Notification() {}, { permission: 'default', requestPermission }))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('onboarding step 8 reminders copy', () => {
  it('says choices are saved with the profile, reminders are turned on from Reminders, and no permission is asked now', () => {
    render(<Harness onDraft={() => {}} />)
    const copy = screen.getByText(/Your choices are saved with your profile\./)
    expect(copy.textContent).toMatch(/turn on reminders later from Reminders in the account menu/)
    expect(copy.textContent).toMatch(/won’t ask your browser for permission now/)
    expect(document.body.textContent).not.toMatch(/later phase/i)
    expect(document.body.textContent).not.toMatch(/I’ll ask your browser for permission/)
  })

  it('keeps the toggles, quiet hours and hide-previews controls writing their existing keys without requesting permission', () => {
    let latest: Draft | undefined
    render(<Harness onDraft={(d) => (latest = d)} />)

    const water = screen.getByRole('switch', { name: /^Water/ })
    expect(water).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(water)
    expect(latest?.notifications.water).toBe(false)

    fireEvent.change(screen.getByLabelText('Quiet hours start'), { target: { value: '21:30' } })
    fireEvent.change(screen.getByLabelText('Quiet hours end'), { target: { value: '06:45' } })
    expect(latest?.notifications.quietStart).toBe('21:30')
    expect(latest?.notifications.quietEnd).toBe('06:45')

    const hide = screen.getByRole('switch', { name: /Hide sensitive previews/ })
    expect(hide).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(hide)
    expect(latest?.notifications.hidePreviews).toBe(false)

    expect(payloadForStep(8, latest!)).toEqual({
      notifications: expect.objectContaining({ water: false, quietStart: '21:30', quietEnd: '06:45', hidePreviews: false }),
    })
    expect(requestPermission).not.toHaveBeenCalled()
  })
})
