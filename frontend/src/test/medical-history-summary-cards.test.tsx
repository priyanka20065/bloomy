import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import {
  HistorySummaryCards,
  medicalHistoryRecordAnchorId,
} from '../components/medical-history/HistorySummaryCards'
import type { MedicalHistoryRecord } from '../lib/medicalHistory'

const record = (overrides: Partial<MedicalHistoryRecord> = {}): MedicalHistoryRecord => ({
  id: 'history-entry',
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

describe('HistorySummaryCards', () => {
  it('renders exact pure projections with factual source and status labels', () => {
    const items = [
      record({
        id: 'active-condition',
        kind: 'condition',
        title: 'Active condition entry',
        status: 'active',
        source: 'user_entered',
      }),
      record({
        id: 'ongoing-condition',
        kind: 'condition',
        title: 'Ongoing condition entry',
        status: 'ongoing',
        source: 'profile_import',
      }),
      record({
        id: 'resolved-condition',
        kind: 'condition',
        title: 'Resolved condition entry',
        status: 'resolved',
      }),
      record({
        id: 'archived-active-condition',
        kind: 'condition',
        title: 'Archived active condition entry',
        status: 'active',
        archived: true,
      }),
      record({
        id: 'resolved-allergy',
        kind: 'allergy',
        title: 'Resolved allergy entry',
        status: 'resolved',
        source: 'profile_import',
      }),
      record({
        id: 'allergy-without-status',
        kind: 'allergy',
        title: 'Allergy entry without status',
        source: 'user_entered',
      }),
      record({
        id: 'archived-allergy',
        kind: 'allergy',
        title: 'Archived allergy entry',
        archived: true,
      }),
    ]

    const view = render(<HistorySummaryCards items={items} />)
    const conditions = screen.getByRole('region', { name: 'Active Conditions' })
    const allergies = screen.getByRole('region', { name: 'Allergies' })

    expect(within(conditions).getByText('2 entries')).toBeInTheDocument()
    expect(within(allergies).getByText('2 entries')).toBeInTheDocument()
    expect(within(conditions).queryByText('Resolved condition entry')).not.toBeInTheDocument()
    expect(within(conditions).queryByText('Archived active condition entry')).not.toBeInTheDocument()
    expect(within(allergies).queryByText('Archived allergy entry')).not.toBeInTheDocument()

    const ongoing = within(conditions).getByRole('link', { name: /Ongoing condition entry/i })
    expect(ongoing).toHaveAttribute(
      'href',
      `#${medicalHistoryRecordAnchorId('ongoing-condition')}`,
    )
    expect(within(ongoing).getByText('Source: Profile-imported information')).toBeInTheDocument()
    expect(within(ongoing).getByText('Status: Ongoing')).toBeInTheDocument()

    const resolvedAllergy = within(allergies).getByRole('link', {
      name: /Resolved allergy entry/i,
    })
    expect(resolvedAllergy).toHaveAttribute(
      'href',
      `#${medicalHistoryRecordAnchorId('resolved-allergy')}`,
    )
    expect(within(resolvedAllergy).getByText('Source: Profile-imported information'))
      .toBeInTheDocument()
    expect(within(resolvedAllergy).getByText('Status: Resolved')).toBeInTheDocument()

    const allergyWithoutStatus = within(allergies).getByRole('link', {
      name: /Allergy entry without status/i,
    })
    expect(within(allergyWithoutStatus).getByText('Source: User-entered information'))
      .toBeInTheDocument()
    expect(within(allergyWithoutStatus).getByText('Status: Not provided')).toBeInTheDocument()

    const links = screen.getAllByRole('link')
    expect(links).toHaveLength(4)
    for (const link of links) {
      expect(link.getAttribute('href')).toMatch(/^#medical-history-record-/)
    }
    expect(view.container).not.toHaveTextContent(/clinically confirmed|diagnosed|diagnosis/i)
  })

  it('shows distinct empty states when archived and ineligible records are projected out', () => {
    render(
      <HistorySummaryCards
        items={[
          record({
            id: 'resolved-condition',
            kind: 'condition',
            title: 'Resolved condition',
            status: 'resolved',
          }),
          record({
            id: 'archived-condition',
            kind: 'condition',
            title: 'Archived active condition',
            status: 'active',
            archived: true,
          }),
          record({
            id: 'archived-allergy',
            kind: 'allergy',
            title: 'Archived allergy',
            archived: true,
          }),
          record({ id: 'procedure', kind: 'procedure', title: 'Procedure entry' }),
        ]}
      />,
    )

    const conditions = screen.getByRole('region', { name: 'Active Conditions' })
    const allergies = screen.getByRole('region', { name: 'Allergies' })

    expect(within(conditions).getByText('No active condition entries')).toBeInTheDocument()
    expect(within(conditions).getByText(/non-archived condition entries/i)).toBeInTheDocument()
    expect(within(allergies).getByText('No allergy entries')).toBeInTheDocument()
    expect(within(allergies).getByText(/non-archived allergy entries/i)).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('uses a narrow-first responsive grid and wrapping card content', () => {
    render(
      <HistorySummaryCards
        items={[
          record({
            id: 'long-entry',
            kind: 'condition',
            title: 'A user-entered condition title that may need to wrap on a narrow screen',
            status: 'active',
          }),
        ]}
      />,
    )

    const summaries = screen.getByTestId('medical-history-summary-cards')
    expect(summaries).toHaveClass('min-w-0', 'grid-cols-1', 'md:grid-cols-2')

    const link = screen.getByRole('link', { name: /condition title that may need to wrap/i })
    expect(link).toHaveClass('min-w-0')
    expect(within(link).getByText(/condition title that may need to wrap/i)).toHaveClass(
      'break-words',
    )
  })
})
