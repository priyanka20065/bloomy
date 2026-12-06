import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { HistoryImportDialog } from '../components/medical-history/HistoryImportDialog'
import {
  planHistoryImport,
  type HistoryImportProfile,
  type MedicalHistoryRecord,
} from '../lib/medicalHistory'
import type { HistoryImportExecutionReport } from '../lib/hooks/useMedicalHistory'

const historyRecord = (
  overrides: Partial<MedicalHistoryRecord> = {},
): MedicalHistoryRecord => ({
  id: 'history-record',
  kind: 'condition',
  title: 'History record',
  status: 'unknown',
  archived: false,
  source: 'profile_import',
  date: null,
  clientId: null,
  createdAt: '2026-03-12T10:00:00.000Z',
  updatedAt: '2026-03-12T10:00:00.000Z',
  ...overrides,
})

const expectCount = (label: string, value: number) => {
  const counts = screen.getByLabelText('History import counts')
  const term = within(counts).getByText(label)
  expect(term.nextElementSibling).toHaveTextContent(String(value))
}

describe('HistoryImportDialog', () => {
  it('shows normalized condition and allergy candidates, invalid entries, and non-destructive source labels', () => {
    const profile = Object.freeze({
      conditions: Object.freeze(['  Migraine   HISTORY  ', '   ', 42]),
      allergies: Object.freeze([' Pollen ']),
    }) satisfies HistoryImportProfile
    const before = JSON.stringify(profile)

    render(
      <HistoryImportDialog
        profile={profile}
        existing={[]}
        onImport={vi.fn(async () => ({
          created: 2,
          matched: 0,
          skipped: 0,
          invalid: 2,
          incomplete: 0,
        }))}
        onClose={vi.fn()}
      />,
    )

    expect(screen.getByRole('dialog', { name: 'Import profile history' })).toHaveAccessibleDescription(
      'Review profile conditions and allergies before creating Medical History entries.',
    )
    expect(screen.getByRole('heading', { name: 'Your profile stays unchanged' })).toBeVisible()
    expect(screen.getByText(/does not edit or remove your profile conditions or allergies/i)).toBeVisible()
    expect(screen.getAllByText('Profile-imported information')).toHaveLength(3)
    expect(screen.getByText('migraine history')).toBeVisible()
    expect(screen.getByText('pollen')).toBeVisible()

    const invalid = screen.getByRole('list', { name: 'Invalid profile entries' })
    expect(within(invalid).getByText('Condition profile entry 2')).toBeVisible()
    expect(within(invalid).getByText('Blank profile entry')).toBeVisible()
    expect(within(invalid).getByText('This profile entry is blank.')).toBeVisible()
    expect(within(invalid).getByText('Condition profile entry 3')).toBeVisible()
    expect(within(invalid).getByText('Non-text profile entry')).toBeVisible()
    expect(within(invalid).getByText('This profile entry is not text.')).toBeVisible()

    expect(screen.getByRole('button', { name: 'Import 2 entries' })).toHaveFocus()
    expect(JSON.stringify(profile)).toBe(before)
  })

  it('announces partial progress, offers retry, and finishes with all four result counts', async () => {
    const user = userEvent.setup()
    const profile: HistoryImportProfile = {
      conditions: ['First condition', 'Second condition'],
      allergies: [],
    }
    const partial: HistoryImportExecutionReport = {
      created: 1,
      matched: 0,
      skipped: 0,
      invalid: 0,
      incomplete: 1,
    }
    const complete: HistoryImportExecutionReport = {
      created: 2,
      matched: 0,
      skipped: 0,
      invalid: 0,
      incomplete: 0,
    }
    const onImport = vi.fn(async () => partial)
    const onRetry = vi.fn(async () => true)

    function ImportHarness() {
      const [report, setReport] = useState<HistoryImportExecutionReport | null>(null)
      const [error, setError] = useState<string | null>(null)

      return (
        <HistoryImportDialog
          profile={profile}
          existing={[]}
          report={report}
          error={error}
          onImport={async () => {
            const next = await onImport()
            setReport(next)
            setError('Some profile entries could not be imported. Retry the remaining entries.')
            return next
          }}
          onRetry={async () => {
            const retried = await onRetry()
            setReport(complete)
            setError(null)
            return retried
          }}
          onClose={vi.fn()}
        />
      )
    }

    render(<ImportHarness />)
    await user.click(screen.getByRole('button', { name: 'Import 2 entries' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Some profile entries could not be imported. Retry the remaining entries.',
    )
    expect(screen.getByRole('progressbar', { name: 'History import progress' })).toHaveAttribute(
      'aria-valuenow',
      '50',
    )
    expect(screen.getByRole('status')).toHaveTextContent(
      'History import paused. 1 of 2 candidates processed; 1 entry remains.',
    )
    expectCount('Created', 1)
    expectCount('Matched', 0)
    expectCount('Skipped', 0)
    expectCount('Invalid', 0)

    await user.click(screen.getByRole('button', { name: 'Retry remaining entries' }))

    await waitFor(() => {
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(screen.getByRole('heading', { name: 'Import complete' })).toBeVisible()
    })
    expect(screen.getByRole('progressbar', { name: 'History import progress' })).toHaveAttribute(
      'aria-valuenow',
      '100',
    )
    expect(screen.getByRole('status')).toHaveTextContent(
      'History import complete. Created 2, matched 0, skipped 0, invalid 0.',
    )
    expectCount('Created', 2)
    expectCount('Matched', 0)
    expectCount('Skipped', 0)
    expectCount('Invalid', 0)
    expect(onImport).toHaveBeenCalledTimes(1)
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('visibly matches a repeated import without offering to create duplicates', async () => {
    const user = userEvent.setup()
    const profile = Object.freeze({
      conditions: Object.freeze([' Asthma ']),
      allergies: Object.freeze(['Peanuts']),
    }) satisfies HistoryImportProfile
    const firstPlan = planHistoryImport(profile, [])
    const persisted = firstPlan.created.map((candidate, index) => historyRecord({
      ...candidate.data,
      id: `persisted-${index}`,
      clientId: candidate.clientId,
    }))
    const onImport = vi.fn(async (): Promise<HistoryImportExecutionReport> => ({
      created: 0,
      matched: 2,
      skipped: 0,
      invalid: 0,
      incomplete: 0,
    }))
    const onClose = vi.fn()

    render(
      <HistoryImportDialog
        profile={profile}
        existing={persisted}
        onImport={onImport}
        onClose={onClose}
      />,
    )

    expect(screen.getByText('0 ready entries')).toBeVisible()
    expect(screen.getAllByText('Already matched — no duplicate will be created')).toHaveLength(2)
    expect(screen.getByRole('status')).toHaveTextContent(
      'No new entries to import. Existing normalized matches will not be duplicated.',
    )
    expect(screen.queryByRole('button', { name: /Import/ })).not.toBeInTheDocument()
    expectCount('Created', 0)
    expectCount('Matched', 2)
    expectCount('Skipped', 0)
    expectCount('Invalid', 0)

    const done = screen.getByRole('button', { name: 'Done' })
    expect(done).toHaveFocus()
    await user.click(done)

    expect(onImport).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
