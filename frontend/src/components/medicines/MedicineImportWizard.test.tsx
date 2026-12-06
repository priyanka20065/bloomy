import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import {
  configureMedicineImport,
  partitionMedicineImport,
  type Medicine,
  type MedicineImportSelection,
} from '../../lib/medicines'
import {
  MEDICINE_IMPORT_ERRORS,
  type MedicineImportExecutionReport,
} from '../../lib/hooks/useMedicines'
import { MedicineImportWizard, type MedicineImportWizardProps } from './MedicineImportWizard'

const PROFILE: unknown[] = ['Aspirin', '  aspirin ', 'Vitamin   D', '', 42]

const savedAspirin: Medicine = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Aspirin',
  kind: 'medicine',
  scheduleMode: 'scheduled',
  times: ['08:00'],
  status: 'active',
  date: null,
  clientId: 'care-mi:test',
  createdAt: '2026-11-01T08:00:00.000Z',
  updatedAt: '2026-11-01T08:00:00.000Z',
}

const report = (
  overrides: Partial<MedicineImportExecutionReport>,
): MedicineImportExecutionReport => ({
  created: 0,
  matched: 0,
  skipped: 1,
  notImported: 2,
  convertedLogs: 0,
  incomplete: 0,
  ...overrides,
})

const baseProps = (
  overrides: Partial<MedicineImportWizardProps> = {},
): MedicineImportWizardProps => ({
  plan: partitionMedicineImport(PROFILE, []),
  existing: [],
  report: null,
  action: null,
  actionError: null,
  actionLoading: false,
  onImport: vi.fn().mockResolvedValue(null),
  onRetry: vi.fn().mockResolvedValue(true),
  onClose: vi.fn(),
  ...overrides,
})

const candidate = (name: string) => screen.getByRole('listitem', { name })

describe('MedicineImportWizard', () => {
  it('shows one unconfigured candidate per normalized name and keeps every source row', () => {
    render(<MedicineImportWizard {...baseProps()} />)

    const candidates = within(
      screen.getByRole('list', { name: 'New medicine names' }),
    ).getAllByRole('listitem')
    expect(candidates).toHaveLength(2)
    expect(candidate('Aspirin')).toHaveTextContent('Normalized match name: aspirin')
    expect(candidate('Vitamin D')).toHaveTextContent('Normalized match name: vitamin d')

    // Nothing is chosen for the user, and no routine time exists before a schedule is chosen.
    expect(screen.getAllByRole('radio').every((radio) => !(radio as HTMLInputElement).checked))
      .toBe(true)
    expect(screen.queryByLabelText(/Routine time 1/)).not.toBeInTheDocument()

    expect(screen.getByRole('list', { name: 'Repeated profile names' })).toHaveTextContent('aspirin')
    const invalid = screen.getByRole('list', { name: 'Profile entries that cannot be imported' })
    expect(within(invalid).getAllByRole('listitem')).toHaveLength(2)
    expect(invalid).toHaveTextContent('This profile entry is blank.')
    expect(invalid).toHaveTextContent('This profile entry is not text.')
  })

  it('requires kind, schedule mode, and a routine time before calling the import', async () => {
    const user = userEvent.setup()
    const props = baseProps()
    render(<MedicineImportWizard {...props} />)

    await user.click(screen.getByRole('button', { name: 'Import 2 medicines' }))
    expect(props.onImport).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent('Some import choices need attention')
    const aspirin = candidate('Aspirin')
    expect(within(aspirin).getByText('Choose medicine or supplement.')).toBeInTheDocument()
    expect(within(aspirin).getByText('Choose scheduled routine or as needed.')).toBeInTheDocument()
    expect(within(aspirin).getByRole('radio', { name: 'Medicine' })).toHaveFocus()

    await user.click(within(aspirin).getByRole('radio', { name: 'Medicine' }))
    await user.click(within(aspirin).getByRole('radio', { name: 'Scheduled routine' }))
    await user.click(within(candidate('Vitamin D')).getByRole('checkbox', {
      name: 'Import this medicine for Vitamin D',
    }))
    await user.click(screen.getByRole('button', { name: 'Import 1 medicine' }))

    expect(props.onImport).not.toHaveBeenCalled()
    expect(within(aspirin).getByText('Add at least one routine time.')).toBeInTheDocument()
    expect(within(aspirin).getByLabelText('Routine time 1 for Aspirin')).toHaveFocus()
  })

  it('sends only the user choices, then keeps them through a retryable failure and reports counts', async () => {
    const user = userEvent.setup()
    const paused = report({ created: 1, incomplete: 1 })
    const props = baseProps({ onImport: vi.fn().mockResolvedValue(paused) })
    const { rerender } = render(<MedicineImportWizard {...props} />)

    const aspirin = candidate('Aspirin')
    await user.click(within(aspirin).getByRole('radio', { name: 'Medicine' }))
    await user.click(within(aspirin).getByRole('radio', { name: 'Scheduled routine' }))
    fireEvent.change(within(aspirin).getByLabelText('Routine time 1 for Aspirin'), {
      target: { value: '20:00' },
    })
    await user.click(within(aspirin).getByRole('button', { name: 'Add routine time for Aspirin' }))
    fireEvent.change(within(aspirin).getByLabelText('Routine time 2 for Aspirin'), {
      target: { value: '08:00' },
    })
    await user.click(within(aspirin).getByRole('checkbox', {
      name: 'Also convert earlier checkmarks for Aspirin',
    }))
    const vitamin = candidate('Vitamin D')
    await user.click(within(vitamin).getByRole('radio', { name: 'Supplement' }))
    await user.click(within(vitamin).getByRole('radio', { name: 'As needed' }))

    await user.click(screen.getByRole('button', { name: 'Import 2 medicines' }))
    await waitFor(() => expect(props.onImport).toHaveBeenCalledTimes(1))

    const selections = vi.mocked(props.onImport).mock.calls[0][0] as MedicineImportSelection[]
    expect(selections).toEqual([
      {
        candidate: { sourceIndex: 0, name: 'Aspirin', normalizedName: 'aspirin' },
        draft: {
          kind: 'medicine',
          scheduleMode: 'scheduled',
          times: ['20:00', '08:00'],
          startDate: null,
          status: 'active',
        },
        importLegacyLogs: true,
      },
      {
        candidate: { sourceIndex: 2, name: 'Vitamin   D', normalizedName: 'vitamin d' },
        draft: { kind: 'supplement', scheduleMode: 'as_needed', startDate: null, status: 'active' },
      },
    ])
    for (const selection of selections) {
      expect('error' in configureMedicineImport(selection.candidate, selection.draft)).toBe(false)
    }

    rerender(
      <MedicineImportWizard
        {...props}
        report={paused}
        action="import"
        actionError={MEDICINE_IMPORT_ERRORS.failed}
      />,
    )

    expect(screen.getByRole('alert')).toHaveTextContent(MEDICINE_IMPORT_ERRORS.failed)
    expect(screen.getByRole('status')).toHaveTextContent('1 entry remains. Your choices are kept.')
    expect(within(aspirin).getByRole('radio', { name: 'Medicine' })).toBeChecked()
    expect(within(aspirin).getByRole('radio', { name: 'Medicine' })).toBeDisabled()
    expect(within(aspirin).getByLabelText('Routine time 1 for Aspirin')).toHaveValue('20:00')
    expect(within(aspirin).getByLabelText('Routine time 2 for Aspirin')).toHaveValue('08:00')
    expect(within(vitamin).getByRole('radio', { name: 'As needed' })).toBeChecked()
    expect(aspirin).toHaveTextContent('Processed — no duplicate created')
    expect(vitamin).toHaveTextContent('Not imported yet — retry will continue')
    expect(screen.queryByRole('button', { name: /^Import/ })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Retry remaining entries' }))
    expect(props.onRetry).toHaveBeenCalledTimes(1)

    rerender(
      <MedicineImportWizard
        {...props}
        report={report({ created: 2, convertedLogs: 3, notImported: 3 })}
      />,
    )
    expect(screen.getByRole('heading', { name: 'Import complete' })).toBeInTheDocument()
    const list = screen.getByLabelText('Medicine import counts')
    expect(list).toHaveTextContent('Created2')
    expect(list).toHaveTextContent('Matched0')
    expect(list).toHaveTextContent('Skipped1')
    expect(list).toHaveTextContent('Not imported3')
    expect(screen.getByText('Earlier checkmarks converted to medicine logs: 3')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Done' })).toBeEnabled()
    expect(screen.getByRole('list', { name: 'Profile entries that cannot be imported' }))
      .toBeInTheDocument()
  })

  it('reconciles a repeated import as already saved and can convert its earlier checkmarks', async () => {
    const user = userEvent.setup()
    const props = baseProps({
      plan: partitionMedicineImport(['Aspirin'], [savedAspirin]),
      existing: [savedAspirin],
    })
    render(<MedicineImportWizard {...props} />)

    expect(screen.getByText('No new medicine names were found in your profile.')).toBeInTheDocument()
    const saved = screen.getByRole('list', { name: 'Already saved' })
    expect(saved).toHaveTextContent('Already saved — no duplicate will be created')
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()

    await user.click(within(saved).getByRole('checkbox', {
      name: 'Convert earlier checkmarks for Aspirin',
    }))
    await user.click(screen.getByRole('button', { name: 'Convert earlier checkmarks' }))

    await waitFor(() => expect(props.onImport).toHaveBeenCalledTimes(1))
    const [selection] = vi.mocked(props.onImport).mock.calls[0][0]
    expect(selection.candidate).toEqual({ sourceIndex: 0, name: 'Aspirin', normalizedName: 'aspirin' })
    expect(selection.importLegacyLogs).toBe(true)
  })

  it('keeps choices editable after a rejected import that sent nothing', async () => {
    const user = userEvent.setup()
    const props = baseProps({ plan: partitionMedicineImport(['Aspirin'], []) })
    const { rerender } = render(<MedicineImportWizard {...props} />)

    const aspirin = candidate('Aspirin')
    await user.click(within(aspirin).getByRole('radio', { name: 'Supplement' }))
    await user.click(within(aspirin).getByRole('radio', { name: 'As needed' }))
    await user.click(screen.getByRole('button', { name: 'Import 1 medicine' }))
    await waitFor(() => expect(props.onImport).toHaveBeenCalledTimes(1))

    rerender(
      <MedicineImportWizard
        {...props}
        action="import"
        actionError={MEDICINE_IMPORT_ERRORS.outdated}
      />,
    )

    expect(screen.getByRole('alert')).toHaveTextContent(MEDICINE_IMPORT_ERRORS.outdated)
    expect(screen.queryByRole('button', { name: 'Retry remaining entries' })).not.toBeInTheDocument()
    expect(within(aspirin).getByRole('radio', { name: 'Supplement' })).toBeChecked()
    expect(within(aspirin).getByRole('radio', { name: 'Supplement' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Import 1 medicine' })).toBeEnabled()
  })
})
