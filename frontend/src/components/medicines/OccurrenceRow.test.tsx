import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { MEDICINE_LOG_ACTION_ERRORS } from '../../lib/hooks/useMedicines'
import {
  scheduledClientId,
  type DueOccurrence,
  type MedicineLog,
  type MedicineLogPatch,
  type MedicineLogStatus,
} from '../../lib/medicines'
import { OCCURRENCE_ROW_MESSAGES, OccurrenceRow, type OccurrenceRowProps } from './OccurrenceRow'

const MEDICINE_ID = '3f1c2b7a-9d4e-4c1a-8b6f-2a5d7e9c0b11'
const TODAY = '2025-03-12'

const occurrenceFor = (overrides: Partial<DueOccurrence> = {}): DueOccurrence => {
  const date = overrides.date ?? TODAY
  const time = overrides.time ?? '08:30'
  return {
    key: scheduledClientId(MEDICINE_ID, date, time),
    medicineId: MEDICINE_ID,
    medicineName: 'Vitamin D',
    kind: 'supplement',
    date,
    time,
    log: null,
    elapsed: true,
    ...overrides,
  }
}

const logFor = (occurrence: DueOccurrence, status: MedicineLogStatus, note?: string): MedicineLog => ({
  id: `log-${status}`,
  date: occurrence.date,
  clientId: occurrence.key,
  medicineId: occurrence.medicineId,
  scheduledTime: occurrence.time,
  status,
  loggedAt: '2025-03-12T08:31:00.000Z',
  createdAt: '2025-03-12T08:31:00.000Z',
  updatedAt: '2025-03-12T08:31:00.000Z',
  ...(note === undefined ? {} : { note }),
})

/** Mirrors the page: the parent owns the occurrence and replaces it after a confirmed save. */
function Harness({
  initial,
  result = 'success',
  onMarkSpy = () => {},
  onEditSpy = () => {},
  onUndoSpy = () => {},
}: {
  initial: DueOccurrence
  result?: 'success' | 'failure'
  onMarkSpy?: (occurrence: DueOccurrence, status: MedicineLogStatus) => void
  onEditSpy?: (log: MedicineLog, patch: MedicineLogPatch) => void
  onUndoSpy?: (log: MedicineLog) => void
}) {
  const [occurrence, setOccurrence] = useState(initial)
  const props: OccurrenceRowProps = {
    occurrence,
    today: TODAY,
    onMark: async (target, status) => {
      onMarkSpy(target, status)
      if (result === 'failure') return null
      const saved = logFor(target, status)
      setOccurrence({ ...target, log: saved })
      return saved
    },
    onEditLog: async (log, patch) => {
      onEditSpy(log, patch)
      if (result === 'failure') return null
      const saved: MedicineLog = { ...log, ...patch, updatedAt: '2025-03-12T09:00:00.000Z' }
      setOccurrence((current) => ({ ...current, log: saved }))
      return saved
    },
    onUndo: async (log) => {
      onUndoSpy(log)
      if (result === 'failure') return false
      setOccurrence((current) => ({ ...current, log: null }))
      return true
    },
  }
  return (
    <ul>
      <OccurrenceRow {...props} />
    </ul>
  )
}

const liveRegion = () => screen.getByRole('status')

describe('OccurrenceRow', () => {
  it('shows name, kind, Local_Day, routine time, and a text state for each log status', () => {
    const base = occurrenceFor()
    const { rerender } = render(<Harness initial={base} />)

    const row = screen.getByRole('listitem', { name: 'Vitamin D' })
    expect(within(row).getByText(/Supplement/)).toBeInTheDocument()
    expect(within(row).getByText('Today, Wed, Mar 12, 2025')).toHaveAttribute('datetime', TODAY)
    expect(within(row).getByText('08:30')).toHaveAttribute('datetime', '08:30')
    expect(within(row).getByTestId('occurrence-state')).toHaveTextContent('Not logged')
    expect(row).toHaveTextContent('Personal log status: Not logged')

    rerender(<Harness key="taken" initial={{ ...base, log: logFor(base, 'taken') }} />)
    expect(screen.getByTestId('occurrence-state')).toHaveTextContent('Taken')
    rerender(<Harness key="skipped" initial={{ ...base, log: logFor(base, 'skipped') }} />)
    expect(screen.getByTestId('occurrence-state')).toHaveTextContent('Skipped')
    rerender(<Harness key="later" initial={{ ...base, elapsed: false }} />)
    expect(screen.getByTestId('occurrence-state')).toHaveTextContent('Not logged yet')
  })

  it('marks taken, announces politely, and keeps keyboard focus in the row', async () => {
    const user = userEvent.setup()
    const onMarkSpy = vi.fn()
    const occurrence = occurrenceFor()
    render(<Harness initial={occurrence} onMarkSpy={onMarkSpy} />)

    const markTaken = screen.getByRole('button', { name: /^Mark taken for Vitamin D at 08:30/ })
    markTaken.focus()
    await user.keyboard('{Enter}')

    expect(onMarkSpy).toHaveBeenCalledWith(occurrence, 'taken')
    await waitFor(() => expect(screen.getByTestId('occurrence-state')).toHaveTextContent('Taken'))
    expect(liveRegion()).toHaveAttribute('aria-live', 'polite')
    expect(liveRegion()).toHaveTextContent(OCCURRENCE_ROW_MESSAGES.taken)
    expect(screen.getByRole('button', { name: /^Edit log/ })).toHaveFocus()
    expect(screen.queryByRole('button', { name: /^Mark taken/ })).not.toBeInTheDocument()
  })

  it('announces a failed mark, keeps the previous state, and retries the same action', async () => {
    const user = userEvent.setup()
    const onMarkSpy = vi.fn()
    render(<Harness initial={occurrenceFor()} result="failure" onMarkSpy={onMarkSpy} />)

    await user.click(screen.getByRole('button', { name: /^Mark skipped/ }))

    expect(await screen.findByText(MEDICINE_LOG_ACTION_ERRORS.mark, { selector: 'p:not([role])' }))
      .toBeInTheDocument()
    expect(liveRegion()).toHaveTextContent(MEDICINE_LOG_ACTION_ERRORS.mark)
    expect(screen.getByTestId('occurrence-state')).toHaveTextContent('Not logged')

    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(onMarkSpy).toHaveBeenCalledTimes(2))
    expect(onMarkSpy).toHaveBeenLastCalledWith(expect.objectContaining({ key: occurrenceFor().key }), 'skipped')
  })

  it('disables every logging control for a future Local_Day', async () => {
    const user = userEvent.setup()
    const onMarkSpy = vi.fn()
    render(
      <Harness initial={occurrenceFor({ date: '2025-03-13', elapsed: false })} onMarkSpy={onMarkSpy} />,
    )

    const taken = screen.getByRole('button', { name: /^Mark taken/ })
    const skipped = screen.getByRole('button', { name: /^Mark skipped/ })
    expect(taken).toBeDisabled()
    expect(skipped).toBeDisabled()
    expect(taken).toHaveAccessibleDescription(OCCURRENCE_ROW_MESSAGES.future)
    await user.click(taken)
    expect(onMarkSpy).not.toHaveBeenCalled()
  })

  it('edits status and note of the existing log through the dialog and restores focus', async () => {
    const user = userEvent.setup()
    const onEditSpy = vi.fn()
    const base = occurrenceFor()
    const log = logFor(base, 'taken')
    render(<Harness initial={{ ...base, log }} onEditSpy={onEditSpy} />)

    const edit = screen.getByRole('button', { name: /^Edit log personal log for Vitamin D/ })
    await user.click(edit)

    const dialog = screen.getByRole('dialog', { name: 'Edit personal log' })
    expect(within(dialog).getByRole('radio', { name: 'Taken' })).toHaveFocus()
    await user.click(within(dialog).getByRole('radio', { name: 'Skipped' }))
    await user.type(within(dialog).getByRole('textbox', { name: 'Note (optional)' }), 'After lunch')
    await user.click(within(dialog).getByRole('button', { name: 'Save log' }))

    expect(onEditSpy).toHaveBeenCalledWith(log, { status: 'skipped', note: 'After lunch' })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByTestId('occurrence-state')).toHaveTextContent('Skipped')
    expect(liveRegion()).toHaveTextContent(OCCURRENCE_ROW_MESSAGES.edited)
    expect(screen.getByRole('button', { name: /^Edit log/ })).toHaveFocus()
  })

  it('keeps the edit dialog and draft open after a failed save', async () => {
    const user = userEvent.setup()
    const base = occurrenceFor()
    render(<Harness initial={{ ...base, log: logFor(base, 'taken') }} result="failure" />)

    await user.click(screen.getByRole('button', { name: /^Edit log/ }))
    const dialog = screen.getByRole('dialog')
    await user.click(within(dialog).getByRole('radio', { name: 'Skipped' }))
    await user.click(within(dialog).getByRole('button', { name: 'Save log' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(MEDICINE_LOG_ACTION_ERRORS.editLog)
    expect(within(dialog).getByRole('radio', { name: 'Skipped' })).toBeChecked()
    expect(screen.getByTestId('occurrence-state')).toHaveTextContent('Taken')
  })

  it('undoes a log back to the unmarked state', async () => {
    const user = userEvent.setup()
    const onUndoSpy = vi.fn()
    const base = occurrenceFor()
    const log = logFor(base, 'skipped')
    render(<Harness initial={{ ...base, log }} onUndoSpy={onUndoSpy} />)

    await user.click(screen.getByRole('button', { name: /^Undo personal log for Vitamin D/ }))

    expect(onUndoSpy).toHaveBeenCalledWith(log)
    await waitFor(() => expect(screen.getByTestId('occurrence-state')).toHaveTextContent('Not logged'))
    expect(liveRegion()).toHaveTextContent(OCCURRENCE_ROW_MESSAGES.undone)
    expect(screen.getByRole('button', { name: /^Mark taken/ })).toHaveFocus()
  })

  it('locks controls while the page reports another write and gives primary actions a 44 px target', async () => {
    const user = userEvent.setup()
    const onMark = vi.fn().mockResolvedValue(null)
    render(
      <ul>
        <OccurrenceRow
          occurrence={occurrenceFor()}
          today={TODAY}
          disabled
          onMark={onMark}
          onEditLog={vi.fn()}
          onUndo={vi.fn()}
        />
      </ul>,
    )

    const taken = screen.getByRole('button', { name: /^Mark taken/ })
    expect(taken).toHaveAttribute('aria-disabled', 'true')
    await user.click(taken)
    expect(onMark).not.toHaveBeenCalled()
    for (const button of screen.getAllByRole('button')) {
      expect(button).toHaveClass('min-h-11', 'min-w-11')
    }
  })
})
