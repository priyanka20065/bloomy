import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { HistoryOrganizer } from '../components/medical-history'
import type { MedicalHistoryRecord } from '../lib/medicalHistory'

const record = (overrides: Partial<MedicalHistoryRecord> = {}): MedicalHistoryRecord => ({
  id: 'entry',
  kind: 'other',
  title: 'History entry',
  archived: false,
  source: 'user_entered',
  date: null,
  clientId: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
})

const items: MedicalHistoryRecord[] = [
  record({
    id: 'undated',
    kind: 'procedure',
    title: 'Undated procedure',
    status: 'resolved',
    createdAt: '2028-01-01T00:00:00.000Z',
  }),
  record({
    id: 'year-only',
    kind: 'allergy',
    title: 'Pollen allergy',
    status: 'unknown',
    year: 2025,
    dateUncertain: true,
    tags: ['Seasonal'],
  }),
  record({
    id: 'exact',
    kind: 'condition',
    title: 'Migraine history',
    status: 'active',
    date: '2026-04-20',
    clinician: 'Dr Rivera',
    place: 'Community clinic',
    notes: 'User-entered notes',
    tags: ['Neurology'],
  }),
  record({
    id: 'archived',
    kind: 'injury',
    title: 'Archived ankle injury',
    status: 'resolved',
    archived: true,
    date: '2027-01-05',
  }),
]

const renderOrganizer = (source = items) => {
  const actions = {
    onEdit: vi.fn(),
    onArchive: vi.fn(),
    onRestore: vi.fn(),
    onRequestDelete: vi.fn(),
  }
  render(<HistoryOrganizer items={source} {...actions} />)
  return actions
}

const renderedIds = (): string[] =>
  [...document.querySelectorAll<HTMLElement>('[data-history-id]')]
    .map((element) => element.dataset.historyId ?? '')

/** Validates: Requirements 8.1, 8.2, 8.3, 8.4, 8.5, 15.2, 15.6, 15.17 */
describe('Medical History organization views', () => {
  it('searches case-insensitively and keeps deterministic mixed-date ordering', async () => {
    const user = userEvent.setup()
    renderOrganizer()

    expect(renderedIds()).toEqual(['archived', 'exact', 'year-only', 'undated'])
    expect(screen.getByText('April 20, 2026')).toBeInTheDocument()
    expect(screen.getByText('2025 · Date uncertain')).toBeInTheDocument()
    expect(screen.getByText('Date not recorded')).toBeInTheDocument()

    await user.type(screen.getByLabelText('Search'), 'RIVERA')
    expect(renderedIds()).toEqual(['exact'])
    expect(screen.getByRole('status')).toHaveTextContent('1 entry shown')

    await user.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(renderedIds()).toEqual(['archived', 'exact', 'year-only', 'undated'])
  })

  it('preserves Category view while conjunctive filters change', async () => {
    const user = userEvent.setup()
    renderOrganizer()

    const categoryButton = screen.getByRole('button', { name: 'Category' })
    await user.click(categoryButton)
    expect(categoryButton).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('heading', { name: 'Condition' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Allergy' })).toBeInTheDocument()

    await user.selectOptions(screen.getByLabelText('Kind'), 'condition')
    await user.selectOptions(screen.getByLabelText('Status'), 'active')
    await user.selectOptions(screen.getByLabelText('Tag'), 'Neurology')

    expect(categoryButton).toHaveAttribute('aria-pressed', 'true')
    expect(renderedIds()).toEqual(['exact'])
    expect(screen.queryByRole('heading', { name: 'Allergy' })).not.toBeInTheDocument()

    await user.selectOptions(screen.getByLabelText('Archive'), 'archived')
    expect(categoryButton).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('No history entries match')).toBeInTheDocument()
  })

  it('renders stacked cards with edit, archive, restore, and delete triggers', async () => {
    const user = userEvent.setup()
    const current = record({ id: 'current', title: 'Current entry', date: '2026-01-01' })
    const archived = record({
      id: 'past',
      title: 'Past entry',
      archived: true,
      date: '2025-01-01',
    })
    const actions = renderOrganizer([current, archived])

    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    const currentCard = document.querySelector<HTMLElement>('[data-history-id="current"]')!
    expect(currentCard).toHaveClass('min-w-0')

    await user.click(within(currentCard).getByRole('button', { name: 'Edit Current entry' }))
    await user.click(within(currentCard).getByRole('button', { name: 'Archive Current entry' }))
    await user.click(within(currentCard).getByRole('button', { name: 'Delete Current entry' }))
    await user.click(screen.getByRole('button', { name: 'Restore Past entry' }))

    expect(actions.onEdit).toHaveBeenCalledWith(current)
    expect(actions.onArchive).toHaveBeenCalledWith(current)
    expect(actions.onRequestDelete).toHaveBeenCalledWith(current)
    expect(actions.onRestore).toHaveBeenCalledWith(archived)
  })
})
