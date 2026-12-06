import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import {
  MEDICINE_LIMITS,
  MEDICINE_SAVE_REMINDER,
  SCHEDULE_STORAGE_NOTICE,
} from '../../lib/medicines'
import { MedicineEditor } from './MedicineEditor'
import { MedicineScheduleFields } from './MedicineScheduleFields'

const PROHIBITED = /dose|dosage|strength|amount|quantity|unit/i

const describedBy = (element: HTMLElement): string =>
  element.getAttribute('aria-describedby') ?? ''

function renderEditor() {
  const onSave = vi.fn().mockResolvedValue(true)
  render(
    <MedicineEditor
      onSave={onSave}
      onClose={vi.fn()}
      renderSchedule={(props) => <MedicineScheduleFields {...props} />}
    />,
  )
  return { onSave, user: userEvent.setup() }
}

const setTime = (index: number, value: string) =>
  fireEvent.change(screen.getByLabelText(`Routine time ${index}`), { target: { value } })

describe('MedicineScheduleFields', () => {
  it('saves several stored routine times on selected weekdays, with notices by the controls', async () => {
    const { onSave, user } = renderEditor()

    const times = screen.getByRole('group', { name: /Stored routine times/ })
    const schedule = times.parentElement as HTMLElement
    expect(within(schedule).getByText(SCHEDULE_STORAGE_NOTICE)).toBeInTheDocument()
    expect(within(schedule).getByText(MEDICINE_SAVE_REMINDER)).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Every day' })).toBeChecked()

    await user.type(screen.getByRole('textbox', { name: /Name/ }), 'Iron')
    setTime(1, '20:00')
    await user.click(screen.getByRole('button', { name: 'Add routine time' }))
    expect(screen.getByLabelText('Routine time 2')).toHaveFocus()
    setTime(2, '08:00')
    await user.click(screen.getByRole('radio', { name: 'Selected days' }))
    await user.click(screen.getByRole('checkbox', { name: 'Wednesday' }))
    await user.click(screen.getByRole('checkbox', { name: 'Sunday' }))
    await user.click(screen.getByRole('button', { name: 'Save medicine' }))

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(onSave.mock.calls[0][0]).toMatchObject({
      scheduleMode: 'scheduled',
      times: ['20:00', '08:00'],
      weekdays: [0, 3],
    })
    for (const control of screen.getByRole('dialog').querySelectorAll('input, select, textarea')) {
      const labels = Array.from((control as HTMLInputElement).labels ?? [])
      for (const label of labels) expect(label.textContent).not.toMatch(PROHIBITED)
    }
  })

  it('links a duplicate-time error to the time inputs and blocks the save', async () => {
    const { onSave, user } = renderEditor()

    await user.type(screen.getByRole('textbox', { name: /Name/ }), 'Iron')
    setTime(1, '08:00')
    await user.click(screen.getByRole('button', { name: 'Add routine time' }))
    setTime(2, '08:00')
    await user.click(screen.getByRole('button', { name: 'Save medicine' }))

    const error = screen.getByText('Each routine time must be different.')
    const first = screen.getByLabelText('Routine time 1')
    expect(first).toHaveAttribute('aria-invalid', 'true')
    expect(describedBy(first)).toContain(error.id)
    await waitFor(() => expect(first).toHaveFocus())
    expect(onSave).not.toHaveBeenCalled()
  })

  it('requires a day when Selected days is chosen and omits weekdays for Every day', async () => {
    const { onSave, user } = renderEditor()

    await user.type(screen.getByRole('textbox', { name: /Name/ }), 'Iron')
    setTime(1, '08:00')
    await user.click(screen.getByRole('radio', { name: 'Selected days' }))
    await user.click(screen.getByRole('button', { name: 'Save medicine' }))

    const error = screen.getByText('Choose at least one day, or choose Every day.')
    const monday = screen.getByRole('checkbox', { name: 'Monday' })
    expect(monday).toHaveAttribute('aria-invalid', 'true')
    expect(describedBy(monday)).toContain(error.id)
    expect(onSave).not.toHaveBeenCalled()

    await user.click(screen.getByRole('radio', { name: 'Every day' }))
    expect(screen.queryByRole('checkbox', { name: 'Monday' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save medicine' }))

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(onSave.mock.calls[0][0]).not.toHaveProperty('weekdays')
    expect(onSave.mock.calls[0][0]).toMatchObject({ times: ['08:00'] })
  })

  it('caps routine times at the limit and keeps add/remove targets at 44 px', async () => {
    const { user } = renderEditor()

    const add = screen.getByRole('button', { name: 'Add routine time' })
    const removeOnly = screen.getByRole('button', { name: 'Remove routine time 1' })
    expect(removeOnly).toBeDisabled()
    for (const button of [add, removeOnly]) expect(button).toHaveClass('min-h-11', 'min-w-11')

    for (let count = 1; count < MEDICINE_LIMITS.times; count += 1) await user.click(add)
    expect(screen.getByLabelText(`Routine time ${MEDICINE_LIMITS.times}`)).toBeInTheDocument()
    expect(add).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Remove routine time 3' }))
    expect(screen.queryByLabelText(`Routine time ${MEDICINE_LIMITS.times}`)).not.toBeInTheDocument()
    expect(add).toBeEnabled()
  })

  it('does not submit stale times or weekdays after switching to As needed', async () => {
    const { onSave, user } = renderEditor()

    await user.type(screen.getByRole('textbox', { name: /Name/ }), 'Allergy relief')
    setTime(1, '07:15')
    await user.click(screen.getByRole('radio', { name: 'Selected days' }))
    await user.click(screen.getByRole('checkbox', { name: 'Friday' }))
    await user.click(screen.getByRole('radio', { name: 'As needed' }))
    expect(screen.queryByRole('group', { name: /Stored routine times/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save medicine' }))

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    const draft = onSave.mock.calls[0][0]
    expect(draft).toMatchObject({ scheduleMode: 'as_needed' })
    expect(draft).not.toHaveProperty('times')
    expect(draft).not.toHaveProperty('weekdays')
  })

  it('describes how the start and end dates bound the stored routine times', () => {
    renderEditor()

    expect(screen.getByText('Stored routine times apply with no start or end date.')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2026-02-01' } })
    fireEvent.change(screen.getByLabelText('End date'), { target: { value: '2026-01-15' } })
    expect(
      screen.getByText(
        'The end date 2026-01-15 is before the start date 2026-02-01. Choose an end date on or after 2026-02-01.',
      ),
    ).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('End date'), { target: { value: '2026-03-01' } })
    expect(
      screen.getByText('Stored routine times apply from 2026-02-01 through 2026-03-01.'),
    ).toBeInTheDocument()
  })
})
