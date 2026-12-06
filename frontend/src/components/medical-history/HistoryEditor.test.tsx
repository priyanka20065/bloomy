import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { MedicalHistoryRecord } from '../../lib/medicalHistory'
import { HistoryEditor } from './HistoryEditor'

describe('HistoryEditor', () => {
  it('submits every common field through keyboard-operable native controls', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(true)
    const onClose = vi.fn()

    render(<HistoryEditor onSave={onSave} onClose={onClose} />)

    const kind = screen.getByRole('combobox', { name: /Kind/ })
    const title = screen.getByRole('textbox', { name: /Title/ })
    expect(title).toHaveFocus()

    await user.tab({ shift: true })
    expect(kind).toHaveFocus()
    await user.selectOptions(kind, 'procedure')
    await user.tab()
    await user.keyboard('Physical therapy assessment')

    await user.tab()
    const status = screen.getByRole('combobox', { name: 'Status' })
    expect(status).toHaveFocus()
    await user.selectOptions(status, 'ongoing')

    await user.tab()
    const exactDate = screen.getByLabelText('Exact date')
    expect(exactDate).toHaveFocus()
    fireEvent.change(exactDate, { target: { value: '2020-05-04' } })

    await user.tab()
    expect(screen.getByLabelText('Year')).toHaveFocus()
    await user.tab()
    const uncertain = screen.getByRole('checkbox', { name: 'Date is uncertain' })
    expect(uncertain).toHaveFocus()
    await user.keyboard(' ')

    await user.tab()
    const clinician = screen.getByRole('textbox', { name: 'Clinician' })
    expect(clinician).toHaveFocus()
    await user.keyboard('Dr Green')

    await user.tab()
    const place = screen.getByRole('textbox', { name: 'Place' })
    expect(place).toHaveFocus()
    await user.keyboard('Community clinic')

    await user.tab()
    const notes = screen.getByRole('textbox', { name: 'Notes' })
    expect(notes).toHaveFocus()
    await user.keyboard('User-entered details stay in the draft.')

    await user.tab()
    const tags = screen.getByRole('textbox', { name: 'Tags' })
    expect(tags).toHaveFocus()
    await user.keyboard('  rehabilitation  ')
    await user.keyboard('{Enter}')
    expect(screen.getByRole('list', { name: 'Added tags' })).toHaveTextContent('rehabilitation')

    await user.tab()
    expect(screen.getByRole('button', { name: 'Add tag' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Remove tag rehabilitation' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await user.tab()
    const save = screen.getByRole('button', { name: 'Save history item' })
    expect(save).toHaveFocus()
    await user.keyboard('{Enter}')

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(onSave).toHaveBeenCalledWith({
      kind: 'procedure',
      title: 'Physical therapy assessment',
      status: 'ongoing',
      date: '2020-05-04',
      year: undefined,
      dateUncertain: true,
      clinician: 'Dr Green',
      place: 'Community clinic',
      notes: 'User-entered details stay in the draft.',
      tags: ['rehabilitation'],
      archived: false,
      source: 'user_entered',
    })
    expect(onClose).toHaveBeenCalledTimes(1)
    // Tabs and types through every field with userEvent; slow under full-suite load.
  }, 20_000)

  it('links date relationship errors and blocks invalid submissions', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(true)

    render(<HistoryEditor onSave={onSave} onClose={vi.fn()} />)

    await user.type(screen.getByRole('textbox', { name: /Title/ }), 'History item')
    const exactDate = screen.getByLabelText('Exact date')
    const year = screen.getByLabelText('Year')
    fireEvent.change(exactDate, { target: { value: '2020-05-04' } })
    await user.type(year, '2020')
    await user.click(screen.getByRole('button', { name: 'Save history item' }))

    const choiceError = screen.getByRole('alert', {
      name: '',
    })
    expect(choiceError).toHaveTextContent('Choose either an exact date or a year, not both.')
    expect(exactDate).toHaveAttribute('aria-invalid', 'true')
    expect(year).toHaveAttribute('aria-invalid', 'true')
    expect(exactDate.getAttribute('aria-describedby')).toContain(choiceError.id)
    expect(year.getAttribute('aria-describedby')).toContain(choiceError.id)
    expect(onSave).not.toHaveBeenCalled()

    fireEvent.change(exactDate, { target: { value: '' } })
    await user.clear(year)
    const uncertain = screen.getByRole('checkbox', { name: 'Date is uncertain' })
    await user.click(uncertain)
    await user.click(screen.getByRole('button', { name: 'Save history item' }))

    const uncertaintyError = screen.getByText(
      'Add an exact date or year before marking the date as uncertain.',
    )
    expect(uncertaintyError).toHaveAttribute('role', 'alert')
    expect(uncertain).toHaveAttribute('aria-invalid', 'true')
    expect(uncertain.getAttribute('aria-describedby')).toContain(uncertaintyError.id)
    expect(onSave).not.toHaveBeenCalled()
  })

  it('preserves edit values, archive/source state, and the open draft after a failed save', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(null)
    const onClose = vi.fn()
    const record: MedicalHistoryRecord = {
      id: 'c50b65ea-cf46-4202-ad7c-001c83434502',
      clientId: null,
      kind: 'allergy',
      title: 'Seasonal allergy',
      status: 'unknown',
      year: 2018,
      dateUncertain: true,
      clinician: 'Dr Green',
      place: 'Community clinic',
      notes: 'Original notes',
      tags: ['seasonal'],
      reaction: 'Itchy eyes',
      severity: 'mild',
      archived: true,
      source: 'profile_import',
      date: null,
      createdAt: '2020-01-01T00:00:00.000Z',
      updatedAt: '2020-01-01T00:00:00.000Z',
    }

    render(
      <HistoryEditor
        record={record}
        onSave={onSave}
        onClose={onClose}
      />,
    )

    const title = screen.getByRole('textbox', { name: /Title/ })
    await user.clear(title)
    await user.type(title, 'Updated seasonal allergy')
    const notes = screen.getByRole('textbox', { name: 'Notes' })
    await user.clear(notes)
    await user.type(notes, 'Unsaved notes stay visible.')
    await user.click(screen.getByRole('button', { name: 'Save history item' }))

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'allergy',
      title: 'Updated seasonal allergy',
      year: 2018,
      date: null,
      dateUncertain: true,
      archived: true,
      source: 'profile_import',
      notes: 'Unsaved notes stay visible.',
      tags: ['seasonal'],
      reaction: 'Itchy eyes',
      severity: 'mild',
    }))
    expect(onClose).not.toHaveBeenCalled()
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The history item could not be saved. Your changes are still here. Try again.',
    )
    expect(title).toHaveValue('Updated seasonal allergy')
    expect(notes).toHaveValue('Unsaved notes stay visible.')
    expect(screen.getByRole('textbox', { name: 'Reaction' })).toHaveValue('Itchy eyes')
    expect(screen.getByRole('combobox', { name: 'Severity' })).toHaveValue('mild')
    expect(screen.getByRole('button', { name: 'Remove tag seasonal' })).toBeVisible()
    expect(screen.getByLabelText('Year')).toHaveValue(2018)
  })
})

describe('HistoryEditor allergy fields, tags, and provenance', () => {
  it('shows allergy-only controls and submits trimmed unique tags with safe provenance', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(true)
    const view = render(<HistoryEditor onSave={onSave} onClose={vi.fn()} />)

    expect(screen.getByLabelText('Source: User-entered information')).toBeVisible()
    expect(view.container).not.toHaveTextContent(/clinician-confirmed/i)
    expect(screen.queryByRole('textbox', { name: 'Reaction' })).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Severity' })).not.toBeInTheDocument()

    await user.selectOptions(screen.getByRole('combobox', { name: /Kind/ }), 'allergy')
    await user.type(screen.getByRole('textbox', { name: /Title/ }), 'Pollen sensitivity')
    await user.type(screen.getByRole('textbox', { name: 'Reaction' }), 'Watery eyes')
    await user.selectOptions(screen.getByRole('combobox', { name: 'Severity' }), 'moderate')

    const tagInput = screen.getByRole('textbox', { name: 'Tags' })
    await user.type(tagInput, '  seasonal  ')
    await user.click(screen.getByRole('button', { name: 'Add tag' }))
    expect(screen.getByRole('button', { name: 'Remove tag seasonal' })).toBeVisible()

    await user.type(tagInput, 'seasonal')
    await user.click(screen.getByRole('button', { name: 'Add tag' }))
    const duplicateError = screen.getByText('Tags must be unique.')
    expect(duplicateError).toHaveAttribute('role', 'alert')
    expect(tagInput).toHaveAttribute('aria-invalid', 'true')
    expect(tagInput.getAttribute('aria-describedby')).toContain(duplicateError.id)

    await user.clear(tagInput)
    await user.type(tagInput, 'outdoors')
    await user.click(screen.getByRole('button', { name: 'Add tag' }))
    await user.click(screen.getByRole('button', { name: 'Save history item' }))

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'allergy',
      title: 'Pollen sensitivity',
      reaction: 'Watery eyes',
      severity: 'moderate',
      tags: ['seasonal', 'outdoors'],
      source: 'user_entered',
    }))
  })

  it('clears allergy values when kind changes away and preserves compatible edit values', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(true)
    const record: MedicalHistoryRecord = {
      id: '3266f75d-1fef-49ef-98e4-abaf2d514af8',
      clientId: null,
      kind: 'allergy',
      title: 'Pollen sensitivity',
      status: 'unknown',
      tags: ['seasonal'],
      reaction: 'Watery eyes',
      severity: 'moderate',
      archived: false,
      source: 'profile_import',
      date: null,
      createdAt: '2020-01-01T00:00:00.000Z',
      updatedAt: '2020-01-01T00:00:00.000Z',
    }
    const view = render(
      <HistoryEditor record={record} onSave={onSave} onClose={vi.fn()} />,
    )

    expect(screen.getByLabelText('Source: Profile-imported information')).toBeVisible()
    expect(view.container).not.toHaveTextContent(/clinician-confirmed/i)
    expect(screen.getByRole('textbox', { name: 'Reaction' })).toHaveValue('Watery eyes')
    expect(screen.getByRole('combobox', { name: 'Severity' })).toHaveValue('moderate')

    const kind = screen.getByRole('combobox', { name: /Kind/ })
    await user.selectOptions(kind, 'procedure')
    expect(screen.queryByRole('textbox', { name: 'Reaction' })).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Severity' })).not.toBeInTheDocument()

    await user.selectOptions(kind, 'allergy')
    expect(screen.getByRole('textbox', { name: 'Reaction' })).toHaveValue('')
    expect(screen.getByRole('combobox', { name: 'Severity' })).toHaveValue('')

    await user.selectOptions(kind, 'procedure')
    await user.click(screen.getByRole('button', { name: 'Save history item' }))

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    const submitted = onSave.mock.calls[0]?.[0]
    expect(submitted).toMatchObject({
      kind: 'procedure',
      title: 'Pollen sensitivity',
      tags: ['seasonal'],
      source: 'profile_import',
    })
    expect(submitted).not.toHaveProperty('reaction')
    expect(submitted).not.toHaveProperty('severity')
  })

  it('links tag length, uniqueness, and twelve-tag limit feedback to the input', async () => {
    const user = userEvent.setup()
    const startingTags = Array.from({ length: 11 }, (_, index) => `tag-${index + 1}`)

    render(
      <HistoryEditor
        initialDraft={{ kind: 'condition', title: 'History item', tags: startingTags }}
        onSave={vi.fn().mockResolvedValue(true)}
        onClose={vi.fn()}
      />,
    )

    const tagInput = screen.getByRole('textbox', { name: 'Tags' })
    const addTag = screen.getByRole('button', { name: 'Add tag' })

    await user.type(tagInput, 'x'.repeat(31))
    await user.click(addTag)
    expect(screen.getByText('Tags must be 30 characters or fewer.')).toHaveAttribute('role', 'alert')

    await user.clear(tagInput)
    await user.type(tagInput, 'tag-1')
    await user.click(addTag)
    expect(screen.getByText('Tags must be unique.')).toHaveAttribute('role', 'alert')

    await user.clear(tagInput)
    await user.type(tagInput, '  twelfth  ')
    await user.click(addTag)
    expect(screen.getByText('12 of 12 tags added.')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Remove tag twelfth' })).toBeVisible()

    await user.type(tagInput, 'overflow')
    await user.click(addTag)
    const limitError = screen.getByText('You can add up to 12 tags.')
    expect(limitError).toHaveAttribute('role', 'alert')
    expect(tagInput).toHaveValue('overflow')
    expect(tagInput).toHaveAttribute('aria-invalid', 'true')
    expect(tagInput.getAttribute('aria-describedby')).toContain(limitError.id)
  })
})
