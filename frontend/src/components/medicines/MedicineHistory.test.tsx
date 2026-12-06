import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useMemo, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { addCalendarDays, localDay, parseLocalDate } from '../../lib/careTime'
import { MEDICINE_LOG_ACTION_ERRORS } from '../../lib/hooks/useMedicines'
import {
  groupMedicineHistory,
  scheduledClientId,
  type ISODate,
  type Medicine,
  type MedicineLog,
  type MedicineLogPatch,
  type MedicineLogStatus,
} from '../../lib/medicines'
import {
  MEDICINE_HISTORY_ANNOUNCEMENTS,
  MEDICINE_HISTORY_DATE_ERRORS,
  MedicineHistory,
  formatHistoryDay,
  type MedicineHistoryProps,
} from './MedicineHistory'

const SCHEDULED_ID = '11111111-1111-4111-8111-111111111111'
const AS_NEEDED_ID = '22222222-2222-4222-8222-222222222222'
const STAMP = '2024-01-01T00:00:00.000Z'

const today = localDay() as ISODate
const day = (offset: number) => addCalendarDays(today, offset) as ISODate

const MEDICINES: Medicine[] = [
  {
    id: SCHEDULED_ID,
    name: 'Vitamin D',
    kind: 'supplement',
    scheduleMode: 'scheduled',
    times: ['08:00'],
    status: 'active',
    date: null,
    clientId: null,
    createdAt: STAMP,
    updatedAt: STAMP,
  },
  {
    id: AS_NEEDED_ID,
    name: 'Allergy relief',
    kind: 'medicine',
    scheduleMode: 'as_needed',
    status: 'active',
    date: null,
    clientId: null,
    createdAt: STAMP,
    updatedAt: STAMP,
  },
]

const localInstant = (date: ISODate, hours: number, minutes: number): string => {
  const parts = parseLocalDate(date)!
  return new Date(parts.year, parts.month - 1, parts.day, hours, minutes).toISOString()
}

const scheduledLog = (date: ISODate, status: MedicineLogStatus, note?: string): MedicineLog => ({
  id: `log-${date}`,
  medicineId: SCHEDULED_ID,
  date,
  scheduledTime: '08:00',
  clientId: scheduledClientId(SCHEDULED_ID, date, '08:00'),
  status,
  loggedAt: localInstant(date, 8, 5),
  ...(note === undefined ? {} : { note }),
  createdAt: STAMP,
  updatedAt: STAMP,
})

const asNeededLog = (date: ISODate): MedicineLog => ({
  id: `as-needed-${date}`,
  medicineId: AS_NEEDED_ID,
  date,
  scheduledTime: '14:00',
  clientId: `medicine-log-as-needed:${AS_NEEDED_ID}:entry`,
  status: 'skipped',
  loggedAt: localInstant(date, 14, 10),
  createdAt: STAMP,
  updatedAt: STAMP,
})

const props = (overrides: Partial<MedicineHistoryProps> = {}): MedicineHistoryProps => ({
  history: new Map(),
  medicines: MEDICINES,
  loadHistory: vi.fn().mockResolvedValue(undefined),
  logsLoading: false,
  logsError: null,
  reloadLogs: vi.fn().mockResolvedValue(undefined),
  editLog: vi.fn().mockResolvedValue(null),
  undo: vi.fn().mockResolvedValue(false),
  ...overrides,
})

const rowFor = (log: MedicineLog): HTMLElement => {
  const row = document.querySelector<HTMLElement>(`[data-log-id="${log.id}"]`)
  if (row === null) throw new Error(`row ${log.id} is not rendered`)
  return row
}

/** Keeps logs in React state like the hook, so a loaded range appears in `history`. */
function Harness({
  initial,
  load,
  editLog,
}: {
  initial: MedicineLog[]
  load(from: ISODate, to: ISODate): MedicineLog[]
  editLog: MedicineHistoryProps['editLog']
}) {
  const [logs, setLogs] = useState(initial)
  const history = useMemo(() => groupMedicineHistory(logs), [logs])
  return (
    <MedicineHistory
      {...props({ editLog })}
      history={history}
      loadHistory={async (from, to) => {
        const added = load(from, to)
        setLogs((current) => [...current, ...added])
      }}
    />
  )
}

describe('MedicineHistory', () => {
  it('groups saved logs by date with factual status, name, time, and note details', () => {
    const taken = scheduledLog(today, 'taken', 'With breakfast')
    const entry = asNeededLog(day(-1))
    render(<MedicineHistory {...props({ history: groupMedicineHistory([entry, taken]) })} />)

    const headings = screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)
    expect(headings).toEqual([`Today, ${formatHistoryDay(today)}`, formatHistoryDay(day(-1))])

    const scheduledRow = within(rowFor(taken))
    expect(scheduledRow.getByText('Vitamin D')).toBeInTheDocument()
    expect(rowFor(taken)).toHaveTextContent('Supplement')
    expect(rowFor(taken)).toHaveTextContent('Routine time 08:00')
    expect(rowFor(taken)).toHaveTextContent('Logged at 08:05')
    expect(rowFor(taken)).toHaveTextContent('Personal log status: Taken')
    expect(scheduledRow.getByText('With breakfast')).toBeInTheDocument()
    expect(scheduledRow.getByRole('button', { name: /^Edit/ })).toBeInTheDocument()
    expect(scheduledRow.getByRole('button', { name: /^Undo/ })).toBeInTheDocument()

    // As-needed entries are outside editLog/undo, so they stay read-only.
    const asNeededRow = within(rowFor(entry))
    expect(rowFor(entry)).toHaveTextContent('As-needed entry · Time 14:00')
    expect(rowFor(entry)).toHaveTextContent('Personal log status: Skipped')
    expect(asNeededRow.queryByRole('button')).toBeNull()
    expect(asNeededRow.getByText(/cannot be changed here/)).toBeInTheDocument()

    expect(document.body.textContent).not.toMatch(/missed|adherence|compliance|healthy|risk|great job/i)
  })

  it('renders distinct loading, empty, and error states with a list retry', async () => {
    const user = userEvent.setup()
    const reloadLogs = vi.fn().mockResolvedValue(undefined)
    const view = render(<MedicineHistory {...props({ logsLoading: true })} />)
    expect(screen.getByRole('status', { name: 'Loading your medicine history' })).toBeInTheDocument()

    view.rerender(<MedicineHistory {...props()} />)
    expect(screen.getByText('No personal logs yet')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Load older logs/ })).toBeInTheDocument()

    view.rerender(
      <MedicineHistory {...props({ logsError: 'We could not load your medicine history. Try again.', reloadLogs })} />,
    )
    expect(screen.queryByText('No personal logs yet')).toBeNull()
    expect(screen.getByText('We could not load your medicine history. Try again.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(reloadLogs).toHaveBeenCalledTimes(1)
  })

  it('edits a scheduled log, keeping the draft and showing an error after a failed save', async () => {
    const user = userEvent.setup()
    const log = scheduledLog(day(-2), 'taken', 'First note')
    const editLog = vi.fn<(log: MedicineLog, patch: MedicineLogPatch) => Promise<MedicineLog | null>>()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...log, status: 'skipped', note: 'Away from home' })
    render(<MedicineHistory {...props({ history: groupMedicineHistory([log]), editLog })} />)

    await user.click(within(rowFor(log)).getByRole('button', { name: /^Edit/ }))
    const dialog = screen.getByRole('dialog', { name: 'Edit personal log' })
    await user.click(within(dialog).getByRole('radio', { name: 'Skipped' }))
    const note = within(dialog).getByRole('textbox', { name: 'Note (optional)' })
    await user.clear(note)
    await user.type(note, 'Away from home')
    await user.click(screen.getByRole('button', { name: 'Save log' }))

    await waitFor(() => expect(editLog).toHaveBeenCalledTimes(1))
    expect(editLog).toHaveBeenCalledWith(log, { status: 'skipped', note: 'Away from home' })
    expect(await within(dialog).findByText(MEDICINE_LOG_ACTION_ERRORS.editLog)).toBeInTheDocument()
    expect(within(dialog).getByRole('radio', { name: 'Skipped' })).toBeChecked()
    expect(note).toHaveValue('Away from home')

    await user.click(screen.getByRole('button', { name: 'Save log' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(editLog).toHaveBeenCalledTimes(2)
    expect(screen.getByText(MEDICINE_HISTORY_ANNOUNCEMENTS.updated)).toBeInTheDocument()
  })

  it('undoes a scheduled log and announces the removal', async () => {
    const user = userEvent.setup()
    const log = scheduledLog(today, 'skipped')
    const undo = vi.fn().mockResolvedValue(true)
    render(<MedicineHistory {...props({ history: groupMedicineHistory([log]), undo })} />)

    await user.click(within(rowFor(log)).getByRole('button', { name: /^Undo/ }))
    expect(undo).toHaveBeenCalledWith(log)
    expect(await screen.findByText(MEDICINE_HISTORY_ANNOUNCEMENTS.removed)).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'History' })).toHaveFocus()
  })

  it('loads the next older 30-day range and reports the covered range', async () => {
    const user = userEvent.setup()
    const loadHistory = vi.fn().mockResolvedValue(undefined)
    render(
      <MedicineHistory
        {...props({ history: groupMedicineHistory([scheduledLog(today, 'taken')]), loadHistory })}
      />,
    )
    expect(screen.getByText(`Showing personal logs from ${formatHistoryDay(day(-29))} to today.`))
      .toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Load older logs/ }))
    expect(loadHistory).toHaveBeenCalledWith(day(-59), day(-30))
    expect(
      await screen.findByText(`Showing personal logs from ${formatHistoryDay(day(-59))} to today.`),
    ).toBeInTheDocument()
  })

  it('loads and edits a past date without allowing navigation to a future date', async () => {
    const user = userEvent.setup()
    const past = day(-45)
    const pastLog = scheduledLog(past, 'taken')
    const load = vi.fn((from: ISODate) => (from === past ? [pastLog] : []))
    const editLog = vi.fn().mockResolvedValue({ ...pastLog, status: 'skipped' })
    render(<Harness initial={[scheduledLog(today, 'taken')]} load={load} editLog={editLog} />)

    const dateInput = screen.getByLabelText('Choose a date')
    expect(dateInput).toHaveAttribute('max', today)

    fireEvent.change(dateInput, { target: { value: day(1) } })
    await user.click(screen.getByRole('button', { name: 'Show date' }))
    expect(screen.getByText(MEDICINE_HISTORY_DATE_ERRORS.future)).toBeInTheDocument()
    expect(dateInput).toHaveAttribute('aria-invalid', 'true')
    expect(load).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Today' }))
    const next = screen.getByRole('button', { name: /Next day/ })
    expect(next).toHaveAttribute('aria-disabled', 'true')
    await user.click(next)
    expect(screen.getByRole('heading', { level: 3 })).toHaveTextContent(formatHistoryDay(today))

    fireEvent.change(dateInput, { target: { value: past } })
    await user.click(screen.getByRole('button', { name: 'Show date' }))
    expect(load).toHaveBeenCalledWith(past, day(-30))

    expect(await screen.findByRole('heading', { level: 3, name: formatHistoryDay(past) }))
      .toBeInTheDocument()
    await user.click(within(rowFor(pastLog)).getByRole('button', { name: /^Edit/ }))
    await user.click(screen.getByRole('radio', { name: 'Skipped' }))
    await user.click(screen.getByRole('button', { name: 'Save log' }))
    await waitFor(() => expect(editLog).toHaveBeenCalledWith(pastLog, { status: 'skipped', note: undefined }))
    expect(screen.queryByRole('button', { name: /log taken|log skipped|add/i })).toBeNull()
  })
})
