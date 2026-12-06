import { fireEvent, render, screen, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import {
  HistoryRecordCard,
  MedicalHistoryIntroduction,
  RelatedHealthSections,
} from '../components/medical-history'
import type {
  MedicalHistoryRecord,
  RelatedHealthLink,
  RelatedHealthSection,
} from '../lib/medicalHistory'

const relatedLink = (
  overrides: Partial<RelatedHealthLink> = {},
): RelatedHealthLink => ({
  recordId: 'related-record',
  recordType: 'lab_result',
  section: 'labs',
  label: 'ALT lab result',
  date: '2026-03-05',
  to: '/health/fatty-liver-hub',
  ...overrides,
})

const related = {
  labs: [relatedLink()],
  appointments: [relatedLink({
    recordId: 'appointment-1',
    recordType: 'appointment',
    section: 'appointments',
    label: 'Appointment with Dr Rao',
    date: '2026-03-06',
    to: '/life/appointments',
  })],
  notes: [
    relatedLink({
      recordId: 'pcos-note',
      recordType: 'health_note',
      section: 'notes',
      label: 'PCOS questions',
      date: '2026-03-04',
      to: '/health/pcos-hub',
    }),
    relatedLink({
      recordId: 'general-note',
      recordType: 'health_note',
      section: 'notes',
      label: 'General health note',
      date: '2026-03-03',
      to: '/health',
    }),
  ],
} as const

const historyRecord = (
  overrides: Partial<MedicalHistoryRecord> = {},
): MedicalHistoryRecord => ({
  id: 'history-entry',
  kind: 'condition',
  title: 'History entry',
  status: 'unknown',
  archived: false,
  source: 'user_entered',
  date: null,
  clientId: null,
  createdAt: '2026-03-01T10:00:00.000Z',
  updatedAt: '2026-03-01T10:00:00.000Z',
  ...overrides,
})

const noOpActions = {
  onEdit: vi.fn(),
  onArchive: vi.fn(),
  onRestore: vi.fn(),
  onRequestDelete: vi.fn(),
}

const renderRelated = (
  props: Partial<ComponentProps<typeof RelatedHealthSections>> = {},
) => render(
  <MemoryRouter>
    <RelatedHealthSections {...props} related={props.related ?? related} />
  </MemoryRouter>,
)

/** Validates: Requirements 8.8, 8.9, 8.10, 8.18, 8.19, 8.20, 8.21, 8.22, 13.8, 13.9 */
describe('Medical History read-only related sections and safety labels', () => {
  it('renders separate source-owned sections with only exact owning-feature links', () => {
    const view = renderRelated()

    const labs = screen.getByRole('region', { name: 'Labs' })
    const appointments = screen.getByRole('region', { name: 'Appointments' })
    const notes = screen.getByRole('region', { name: 'Health notes' })

    expect(within(labs).getByRole('link', { name: /ALT lab result/i }))
      .toHaveAttribute('href', '/health/fatty-liver-hub')
    expect(within(appointments).getByRole('link', { name: /Appointment with Dr Rao/i }))
      .toHaveAttribute('href', '/life/appointments')
    expect(within(notes).getByRole('link', { name: /PCOS questions/i }))
      .toHaveAttribute('href', '/health/pcos-hub')
    expect(within(notes).getByRole('link', { name: /General health note/i }))
      .toHaveAttribute('href', '/health')

    expect(screen.getByText(/read-only links to existing records/i)).toBeVisible()
    expect(screen.getByText(/not copied into Medical History/i)).toBeVisible()
    expect(screen.getByTestId('related-health-sections-grid'))
      .toHaveClass('min-w-0', 'grid-cols-1', 'xl:grid-cols-3')
    expect(view.container.querySelector('form')).toBeNull()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(view.container).not.toHaveTextContent(/\b(import|copy|edit|delete)\b/i)
  })

  it('keeps loading, empty, and failure feedback local to each read-only section', () => {
    const retry = vi.fn<(section: RelatedHealthSection) => void>()
    renderRelated({
      related: { labs: [], appointments: [], notes: [] },
      loadingBySection: { labs: true },
      errors: { appointments: 'We could not load appointments. Try again.' },
      onRetry: retry,
    })

    expect(within(screen.getByRole('region', { name: 'Labs' }))
      .getByRole('status')).toHaveTextContent('Loading lab result links')
    expect(within(screen.getByRole('region', { name: 'Appointments' }))
      .getByRole('status')).toHaveTextContent('We could not load appointments')
    expect(within(screen.getByRole('region', { name: 'Health notes' }))
      .getByText('No health-note links are available.')).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: 'Retry appointments' }))
    expect(retry).toHaveBeenCalledOnce()
    expect(retry).toHaveBeenCalledWith('appointments')
  })

  it('shows the fixed organizer, unofficial-record, and emergency notices near the introduction', () => {
    render(<MedicalHistoryIntroduction />)

    expect(screen.getByRole('heading', { name: 'Medical History' })).toBeVisible()
    const notice = screen.getByRole('complementary', { name: 'About this organizer' })
    expect(within(notice).getByText(/personal organizer/i)).toHaveTextContent(
      'does not prescribe or diagnose',
    )
    expect(within(notice).getByText(/not an official medical record/i))
      .toHaveTextContent('emergency medical ID')
    expect(within(notice).getByText('Do not rely on Bloomly data for urgent or emergency care.'))
      .toBeVisible()
    expect(within(notice).getByText(/user-entered or profile-imported information/i))
      .toHaveTextContent('does not verify')
  })

  it('puts a visible source label on every rendered Medical History record', () => {
    const view = render(
      <div>
        <HistoryRecordCard record={historyRecord()} {...noOpActions} />
        <HistoryRecordCard
          record={historyRecord({
            id: 'imported-entry',
            title: 'Imported history entry',
            source: 'profile_import',
          })}
          {...noOpActions}
        />
      </div>,
    )

    expect(screen.getByLabelText('Source: User-entered information')).toBeVisible()
    expect(screen.getByLabelText('Source: Profile-imported information')).toBeVisible()
    expect(view.container).not.toHaveTextContent(/confirmed diagnosis|clinician-confirmed|diagnosed as/i)
  })
})
