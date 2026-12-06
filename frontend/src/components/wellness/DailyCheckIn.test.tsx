import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { CHECK_IN_ERRORS } from '../../lib/hooks/useDailyCheckIn'
import { DIAGNOSTIC_WORDS, MOODS, type WellnessData } from '../../lib/wellness'
import { DailyCheckIn, type DailyCheckInProps } from './DailyCheckIn'

const setup = (overrides: Partial<DailyCheckInProps> = {}) => {
  const props: DailyCheckInProps = {
    value: null,
    savedToday: false,
    saving: false,
    saveError: null,
    canRetry: false,
    onSave: vi.fn(async () => true),
    onRetry: vi.fn(),
    ...overrides,
  }
  const view = render(<DailyCheckIn {...props} />)
  return { ...view, props, user: userEvent.setup() }
}

describe('DailyCheckIn', () => {
  it('renders mood options, energy, and a linked reflection field', () => {
    setup()
    const moods = screen.getByRole('radiogroup', { name: 'Mood' })
    expect(moods.querySelectorAll('[role="radio"]')).toHaveLength(MOODS.length)
    for (const m of MOODS) expect(screen.getByRole('radio', { name: m.label })).toBeInTheDocument()
    expect(screen.getByRole('radiogroup', { name: 'Energy' })).toBeInTheDocument()
    expect(screen.getAllByRole('radio', { name: /^Energy: \d$/ })).toHaveLength(5)
    expect(screen.getByLabelText('Reflection (optional)').tagName).toBe('TEXTAREA')
    expect(screen.getByText('Not saved yet today')).toBeInTheDocument()
  })

  it('pre-fills from the stored day and keeps unrelated hub fields in the saved draft', async () => {
    const value: WellnessData = { mood: 'calm', energy: 3, notes: 'Slow morning', sleepHours: 7, acne: 1, nutrition: { veg: 2 } }
    const { props, user } = setup({ value })
    expect(screen.getByRole('radio', { name: 'Calm' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('radio', { name: 'Energy: 3' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByLabelText('Reflection (optional)')).toHaveValue('Slow morning')

    await user.click(screen.getByRole('radio', { name: 'Happy' }))
    await user.click(screen.getByRole('radio', { name: 'Energy: 5' }))
    const note = screen.getByLabelText('Reflection (optional)')
    await user.clear(note)
    await user.type(note, 'A good walk')
    await user.click(screen.getByRole('button', { name: 'Save check-in' }))

    expect(props.onSave).toHaveBeenCalledWith({ mood: 'happy', energy: 5, notes: 'A good walk', sleepHours: 7, acne: 1, nutrition: { veg: 2 } })
    expect(await screen.findByRole('status')).toHaveTextContent('Check-in saved.')
    expect(value).toEqual({ mood: 'calm', energy: 3, notes: 'Slow morning', sleepHours: 7, acne: 1, nutrition: { veg: 2 } })
  })

  it('shows the saved-today indicator', () => {
    setup({ savedToday: true })
    expect(screen.getByText('Saved today')).toBeInTheDocument()
    expect(screen.queryByText('Not saved yet today')).not.toBeInTheDocument()
  })

  it('shows a quiet error with retry on failure and keeps the entered values', async () => {
    const { props, rerender, user } = setup({ onSave: vi.fn(async () => false) })
    await user.click(screen.getByRole('radio', { name: 'Tired' }))
    await user.type(screen.getByLabelText('Reflection (optional)'), 'Long day')
    await user.click(screen.getByRole('button', { name: 'Save check-in' }))
    rerender(<DailyCheckIn {...props} saveError={CHECK_IN_ERRORS.save} canRetry />)

    expect(screen.getByRole('status')).toHaveTextContent(CHECK_IN_ERRORS.save)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Tired' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByLabelText('Reflection (optional)')).toHaveValue('Long day')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(props.onRetry).toHaveBeenCalledTimes(1)
  })

  it('asks for an answer instead of saving an empty check-in', async () => {
    const { props, user } = setup()
    await user.click(screen.getByRole('button', { name: 'Save check-in' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Add at least one answer before saving.')
    expect(screen.getByRole('form', { name: 'Daily check-in' })).toHaveAccessibleDescription('Add at least one answer before saving.')
    expect(props.onSave).not.toHaveBeenCalled()
  })

  it('has no hub label or medical framing', () => {
    const { container } = setup({ savedToday: true, saveError: CHECK_IN_ERRORS.save, canRetry: true })
    const text = container.textContent ?? ''
    expect(text).not.toMatch(/pcos|liver|hub|symptom|medical|clinical|assessment/i)
    expect(text).not.toMatch(DIAGNOSTIC_WORDS)
  })

  it('is operable with the keyboard alone', async () => {
    const { props, user } = setup()
    await user.tab()
    expect(screen.getByRole('radio', { name: MOODS[0].label })).toHaveFocus()
    await user.keyboard('{Enter}')
    for (let i = 0; i < MOODS.length; i++) await user.tab()
    expect(screen.getByRole('radio', { name: 'Energy: 1' })).toHaveFocus()
    await user.tab()
    await user.keyboard(' ')
    for (let i = 0; i < 4; i++) await user.tab()
    expect(screen.getByLabelText('Reflection (optional)')).toHaveFocus()
    await user.keyboard('Fine')
    await user.tab()
    expect(screen.getByRole('button', { name: 'Save check-in' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(props.onSave).toHaveBeenCalledWith({ mood: MOODS[0].id, energy: 2, notes: 'Fine' })
  })
})
