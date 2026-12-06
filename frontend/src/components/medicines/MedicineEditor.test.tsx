import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import {
  MEDICAL_SAFETY_NOTICE,
  MEDICINE_SAVE_REMINDER,
  type Medicine,
  type MedicineDraft,
} from '../../lib/medicines'
import { MedicineEditor, type MedicineScheduleRenderProps } from './MedicineEditor'

const PROHIBITED = /dose|dosage|strength|amount|quantity|unit/i

const medicine: Medicine = {
  id: '6f1c1a2e-0d3b-4c55-9a7e-2f4b8c9d0e11',
  name: 'Vitamin D',
  kind: 'supplement',
  scheduleMode: 'scheduled',
  times: ['08:00', '20:00'],
  weekdays: [1, 3, 5],
  date: '2026-01-01',
  endDate: '2026-12-31',
  prescribingClinician: 'Dr Lee',
  reason: 'Routine support',
  note: 'With breakfast',
  status: 'active',
  clientId: null,
  createdAt: '2026-01-01T08:00:00.000Z',
  updatedAt: '2026-01-01T08:00:00.000Z',
}

const describedBy = (element: HTMLElement): string =>
  element.getAttribute('aria-describedby') ?? ''

describe('MedicineEditor', () => {
  it('creates a scheduled medicine from every editable field', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(true)
    const onClose = vi.fn()

    render(<MedicineEditor onSave={onSave} onClose={onClose} />)

    expect(screen.getByRole('dialog', { name: 'Add medicine' })).toBeInTheDocument()
    const name = screen.getByRole('textbox', { name: /Name/ })
    expect(name).toHaveFocus()
    expect(name).toBeRequired()

    await user.type(name, 'Vitamin D')
    await user.selectOptions(screen.getByRole('combobox', { name: /Kind/ }), 'supplement')
    expect(screen.getByRole('radio', { name: 'At routine times' })).toBeChecked()
    fireEvent.change(screen.getByLabelText(/Routine time/), { target: { value: '08:30' } })
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2026-01-01' } })
    fireEvent.change(screen.getByLabelText('End date'), { target: { value: '2026-03-31' } })
    await user.type(screen.getByRole('textbox', { name: 'Prescribing clinician' }), 'Dr Lee')
    await user.type(screen.getByRole('textbox', { name: 'Reason' }), 'Routine support')
    await user.type(screen.getByRole('textbox', { name: 'Note' }), 'With breakfast')
    await user.selectOptions(screen.getByRole('combobox', { name: /Status/ }), 'archived')
    await user.click(screen.getByRole('button', { name: 'Save medicine' }))

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(onSave.mock.calls[0][0]).toStrictEqual({
      name: 'Vitamin D',
      kind: 'supplement',
      scheduleMode: 'scheduled',
      times: ['08:30'],
      startDate: '2026-01-01',
      endDate: '2026-03-31',
      prescribingClinician: 'Dr Lee',
      reason: 'Routine support',
      note: 'With breakfast',
      status: 'archived',
    })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('links validation errors to their controls and blocks invalid saves', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(true)

    render(<MedicineEditor onSave={onSave} onClose={vi.fn()} />)

    const name = screen.getByRole('textbox', { name: /Name/ })
    const time = screen.getByLabelText(/Routine time/)
    await user.click(screen.getByRole('button', { name: 'Save medicine' }))

    const nameError = screen.getByText('Enter a name.')
    expect(nameError).toHaveAttribute('role', 'alert')
    expect(name).toHaveAttribute('aria-invalid', 'true')
    expect(describedBy(name)).toContain(nameError.id)
    await waitFor(() => expect(name).toHaveFocus())

    const timeError = screen.getByText('Add at least one routine time.')
    expect(time).toHaveAttribute('aria-invalid', 'true')
    expect(describedBy(time)).toContain(timeError.id)

    await user.type(name, 'Iron')
    expect(name).not.toHaveAttribute('aria-invalid')
    fireEvent.change(time, { target: { value: '09:00' } })
    const start = screen.getByLabelText('Start date')
    const end = screen.getByLabelText('End date')
    fireEvent.change(start, { target: { value: '2026-02-01' } })
    fireEvent.change(end, { target: { value: '2026-01-15' } })
    expect(end).toHaveAttribute('min', '2026-02-01')
    await user.click(screen.getByRole('button', { name: 'Save medicine' }))

    const endError = screen.getByText('End date must be on or after the start date.')
    expect(end).toHaveAttribute('aria-invalid', 'true')
    expect(describedBy(end)).toContain(endError.id)
    await waitFor(() => expect(end).toHaveFocus())
    expect(onSave).not.toHaveBeenCalled()
  })

  it('omits routine times in as-needed mode and keeps them for a switch back', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(true)

    render(<MedicineEditor onSave={onSave} onClose={vi.fn()} />)

    await user.type(screen.getByRole('textbox', { name: /Name/ }), 'Allergy relief')
    fireEvent.change(screen.getByLabelText(/Routine time/), { target: { value: '07:15' } })

    await user.click(screen.getByRole('radio', { name: 'As needed' }))
    expect(screen.queryByLabelText(/Routine time/)).not.toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: 'At routine times' }))
    expect(screen.getByLabelText(/Routine time/)).toHaveValue('07:15')

    await user.click(screen.getByRole('radio', { name: 'As needed' }))
    await user.click(screen.getByRole('button', { name: 'Save medicine' }))

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(onSave.mock.calls[0][0]).toStrictEqual({
      name: 'Allergy relief',
      kind: 'medicine',
      scheduleMode: 'as_needed',
      startDate: null,
      status: 'active',
    })
  })

  it('keeps the draft mounted after a failed save and restores a retry draft', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(null)
    const onClose = vi.fn()

    const { unmount } = render(<MedicineEditor onSave={onSave} onClose={onClose} />)

    await user.type(screen.getByRole('textbox', { name: /Name/ }), 'Magnesium')
    fireEvent.change(screen.getByLabelText(/Routine time/), { target: { value: '21:00' } })
    await user.type(screen.getByRole('textbox', { name: 'Note' }), 'Evening')
    await user.click(screen.getByRole('button', { name: 'Save medicine' }))

    expect(
      await screen.findByText('We could not save this medicine. Your draft is still here. Try again.'),
    ).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('textbox', { name: /Name/ })).toHaveValue('Magnesium')
    expect(screen.getByLabelText(/Routine time/)).toHaveValue('21:00')
    expect(screen.getByRole('textbox', { name: 'Note' })).toHaveValue('Evening')
    expect(screen.getByRole('button', { name: 'Save medicine' })).toBeEnabled()

    const failedDraft = onSave.mock.calls[0][0] as MedicineDraft
    unmount()

    const onClearError = vi.fn()
    render(
      <MedicineEditor
        initialDraft={failedDraft}
        error="We could not add this medicine. Your draft is still here. Try again."
        onClearError={onClearError}
        onSave={vi.fn().mockResolvedValue(true)}
        onClose={vi.fn()}
      />,
    )

    expect(
      screen.getByText('We could not add this medicine. Your draft is still here. Try again.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: /Name/ })).toHaveValue('Magnesium')
    expect(screen.getByLabelText(/Routine time/)).toHaveValue('21:00')
    expect(screen.getByRole('textbox', { name: 'Note' })).toHaveValue('Evening')

    await user.type(screen.getByRole('textbox', { name: 'Note' }), '!')
    expect(onClearError).toHaveBeenCalled()
  })

  it('shows the safety notice and save reminder and has no dose-style control', () => {
    render(<MedicineEditor onSave={vi.fn()} onClose={vi.fn()} />)

    expect(screen.getByText(MEDICAL_SAFETY_NOTICE)).toBeInTheDocument()
    const reminder = screen.getByText(MEDICINE_SAVE_REMINDER)
    const save = screen.getByRole('button', { name: 'Save medicine' })
    expect(describedBy(save)).toContain(reminder.id)
    expect(reminder.closest('footer')).toBe(save.closest('footer'))

    expect(screen.queryByLabelText(PROHIBITED)).not.toBeInTheDocument()
    const dialog = screen.getByRole('dialog')
    for (const control of dialog.querySelectorAll<HTMLInputElement>('input, select, textarea')) {
      const labels = Array.from(control.labels ?? []).map((label) => label.textContent ?? '')
      for (const text of [...labels, control.name, control.id]) {
        expect(text).not.toMatch(PROHIBITED)
      }
    }
  })

  it('edits an existing medicine and preserves times and weekdays it does not show', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(medicine)

    render(<MedicineEditor medicine={medicine} onSave={onSave} onClose={vi.fn()} />)

    expect(screen.getByRole('dialog', { name: 'Edit medicine' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: /Name/ })).toHaveValue('Vitamin D')
    expect(screen.getByRole('combobox', { name: /Kind/ })).toHaveValue('supplement')
    expect(screen.getByLabelText(/Routine time/)).toHaveValue('08:00')
    expect(screen.getByText(/Also stored: 20:00\./)).toBeInTheDocument()
    expect(screen.getByLabelText('Start date')).toHaveValue('2026-01-01')

    await user.click(screen.getByRole('button', { name: 'Save medicine' }))

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(onSave.mock.calls[0][0]).toStrictEqual({
      name: 'Vitamin D',
      kind: 'supplement',
      scheduleMode: 'scheduled',
      times: ['08:00', '20:00'],
      weekdays: [1, 3, 5],
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      prescribingClinician: 'Dr Lee',
      reason: 'Routine support',
      note: 'With breakfast',
      status: 'active',
    })
  })

  it('lets renderSchedule replace the routine-time input and receive schedule errors', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(true)
    const renderSchedule = vi.fn((props: MedicineScheduleRenderProps) => (
      <label>
        Custom times
        <input
          aria-invalid={props.timesError ? true : undefined}
          value={props.times.join(',')}
          onChange={(event) => props.setTimes(event.target.value.split(','))}
        />
      </label>
    ))

    render(
      <MedicineEditor onSave={onSave} onClose={vi.fn()} renderSchedule={renderSchedule} />,
    )

    expect(screen.queryByLabelText(/Routine time/)).not.toBeInTheDocument()
    await user.type(screen.getByRole('textbox', { name: /Name/ }), 'Omega 3')
    await user.click(screen.getByRole('button', { name: 'Save medicine' }))

    expect(renderSchedule).toHaveBeenLastCalledWith(
      expect.objectContaining({ timesError: 'Add at least one routine time.', disabled: false }),
    )
    const custom = screen.getByRole('textbox', { name: 'Custom times' })
    await waitFor(() => expect(custom).toHaveFocus())

    fireEvent.change(custom, { target: { value: '20:00,08:00' } })
    await user.click(screen.getByRole('button', { name: 'Save medicine' }))

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(onSave.mock.calls[0][0]).toMatchObject({ times: ['20:00', '08:00'] })
  })
})
