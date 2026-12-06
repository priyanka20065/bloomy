import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { MEDICINE_LOG_ACTION_ERRORS } from '../../lib/hooks/useMedicines'
import { scheduledClientId, type DueOccurrence, type Medicine, type MedicineLog } from '../../lib/medicines'
import {
  AS_NEEDED_MESSAGES,
  AsNeededSection,
  MedicineTodaySection,
  MedicineUpcomingSection,
} from './MedicineScheduleSections'

const TODAY = '2025-03-12'
const MED_A = '3f1c2b7a-9d4e-4c1a-8b6f-2a5d7e9c0b11'
const MED_B = '7a2d4c1e-5b6f-4a3c-9d8e-1f2a3b4c5d6e'

const occurrence = (date: string, time: string, name = 'Vitamin D', medicineId = MED_A): DueOccurrence => ({
  key: scheduledClientId(medicineId, date as DueOccurrence['date'], time as DueOccurrence['time']),
  medicineId,
  medicineName: name,
  kind: 'supplement',
  date: date as DueOccurrence['date'],
  time: time as DueOccurrence['time'],
  log: null,
  elapsed: date < TODAY,
})

const medicine = (overrides: Partial<Medicine>): Medicine => ({
  id: MED_A,
  name: 'Allergy relief',
  kind: 'medicine',
  scheduleMode: 'as_needed',
  status: 'active',
  date: null,
  clientId: null,
  createdAt: '2025-03-01T00:00:00.000Z',
  updatedAt: '2025-03-01T00:00:00.000Z',
  ...overrides,
})

const savedLog = (medicineId: string): MedicineLog => ({
  id: 'log-1',
  date: TODAY,
  clientId: `medicine-log:${medicineId}:as-needed:x`,
  medicineId,
  status: 'taken',
  loggedAt: '2025-03-12T10:00:00.000Z',
  createdAt: '2025-03-12T10:00:00.000Z',
  updatedAt: '2025-03-12T10:00:00.000Z',
})

const handlers = () => ({
  onMark: vi.fn(async () => null),
  onEditLog: vi.fn(async () => null),
  onUndo: vi.fn(async () => false),
  today: TODAY,
})

const liveRegionOf = (heading: string) => {
  const section = screen.getByRole('region', { name: heading })
  return within(section).getAllByRole('status').at(-1)!
}

describe('MedicineTodaySection', () => {
  it('renders one occurrence row per routine time, then an English empty state when there are none', () => {
    const { rerender } = render(
      <MedicineTodaySection {...handlers()} occurrences={[occurrence(TODAY, '08:00'), occurrence(TODAY, '20:00')]} />,
    )
    const list = screen.getByRole('list', { name: "Today's routine times" })
    expect(within(list).getAllByRole('listitem')).toHaveLength(2)
    expect(within(list).getAllByRole('button', { name: /^Mark taken/ })).toHaveLength(2)

    rerender(<MedicineTodaySection {...handlers()} occurrences={[]} />)
    expect(screen.getByText('No scheduled routine times today.')).toBeInTheDocument()
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
  })

  it('shows a quiet list error with retry, keeps loaded rows, and announces it politely', async () => {
    const onRetry = vi.fn(async () => {})
    render(
      <MedicineTodaySection
        {...handlers()}
        occurrences={[occurrence(TODAY, '08:00')]}
        error="We could not load your medicine logs."
        onRetry={onRetry}
      />,
    )
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(liveRegionOf('Today')).toHaveTextContent('We could not load your medicine logs.')
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })
})

describe('MedicineUpcomingSection', () => {
  it('groups seven-day occurrences under day headings and disables logging for future days', () => {
    render(
      <MedicineUpcomingSection
        {...handlers()}
        occurrences={[occurrence(TODAY, '08:00'), occurrence('2025-03-13', '08:00'), occurrence('2025-03-13', '20:00')]}
      />,
    )
    const todayList = screen.getByRole('list', { name: /^Today, Wed, Mar 12, 2025$/ })
    expect(within(todayList).getByRole('button', { name: /^Mark taken/ })).toBeEnabled()
    const tomorrowList = screen.getByRole('list', { name: 'Thu, Mar 13, 2025' })
    const futureButtons = within(tomorrowList).getAllByRole('button', { name: /^Mark taken/ })
    expect(futureButtons).toHaveLength(2)
    futureButtons.forEach((button) => expect(button).toBeDisabled())
  })
})

describe('AsNeededSection', () => {
  it('lists only active as-needed medicines with a distinct action and no dose wording', () => {
    render(
      <AsNeededSection
        today={TODAY}
        onLogAsNeeded={vi.fn(async () => null)}
        medicines={[
          medicine({}),
          medicine({ id: MED_B, name: 'Morning tablet', scheduleMode: 'scheduled', times: ['08:00'] }),
          medicine({ id: 'archived', name: 'Old cream', status: 'archived' }),
        ]}
      />,
    )
    const section = screen.getByRole('region', { name: 'As-needed medicines' })
    expect(within(section).getAllByRole('listitem')).toHaveLength(1)
    expect(within(section).getByRole('button', { name: 'Log taken now for Allergy relief' })).toBeInTheDocument()
    expect(within(section).queryByRole('button', { name: /Mark taken|Mark skipped/ })).not.toBeInTheDocument()
    expect(section).not.toHaveTextContent(/dose/i)
  })

  it('saves a taken entry for today and announces success without moving focus', async () => {
    const onLogAsNeeded = vi.fn(async (target: Medicine) => savedLog(target.id))
    render(<AsNeededSection today={TODAY} medicines={[medicine({})]} onLogAsNeeded={onLogAsNeeded} />)
    const button = screen.getByRole('button', { name: 'Log taken now for Allergy relief' })
    await userEvent.click(button)

    await waitFor(() => expect(liveRegionOf('As-needed medicines')).toHaveTextContent(AS_NEEDED_MESSAGES.saved))
    expect(onLogAsNeeded).toHaveBeenCalledWith(
      expect.objectContaining({ id: MED_A }),
      expect.objectContaining({ date: TODAY, status: 'taken', loggedAt: expect.any(String) }),
    )
    expect(document.activeElement).toBe(button)
    expect(screen.getByText(/^Last entry saved at \d{2}:\d{2}\.$/)).toBeInTheDocument()
  })

  it('announces a failure, retries through the retry callback, and keeps focus in the row', async () => {
    const onLogAsNeeded = vi.fn(async () => null)
    const onRetryLog = vi.fn(async () => true)
    render(
      <AsNeededSection today={TODAY} medicines={[medicine({})]} onLogAsNeeded={onLogAsNeeded} onRetryLog={onRetryLog} />,
    )
    const button = screen.getByRole('button', { name: 'Log taken now for Allergy relief' })
    await userEvent.click(button)

    await waitFor(() =>
      expect(liveRegionOf('As-needed medicines')).toHaveTextContent(MEDICINE_LOG_ACTION_ERRORS.logAsNeeded),
    )
    expect(document.activeElement).toBe(button)

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(liveRegionOf('As-needed medicines')).toHaveTextContent(AS_NEEDED_MESSAGES.saved))
    expect(onRetryLog).toHaveBeenCalledTimes(1)
    expect(onLogAsNeeded).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    expect(document.activeElement).toBe(button)
  })
})
