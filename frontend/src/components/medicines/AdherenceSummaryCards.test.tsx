import { render, screen, within } from '@testing-library/react'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { MedicineSummaries } from '../../lib/hooks/useMedicines'
import type { AdherenceSummary } from '../../lib/medicines'
import { AdherenceSummaryCards } from './AdherenceSummaryCards'

const summary = (
  days: 7 | 30,
  taken: number,
  skipped: number,
  unlogged: number,
  percentage: number | null,
): AdherenceSummary => ({
  days,
  elapsed: taken + skipped + unlogged,
  taken,
  skipped,
  unlogged,
  percentage,
})

const FORBIDDEN =
  /\b(compliance|compliant|non-?compliant|adherent|effective(ness)?|safe(ty)?|unsafe|healthy|unhealthy|treatment|missed|warning|danger|poor|bad|good|excellent)\b/i

const count = (days: 7 | 30, key: 'taken' | 'skipped' | 'unlogged'): string | null =>
  within(screen.getByTestId(`adherence-${days}-${key}`)).getByRole('definition').textContent

describe('AdherenceSummaryCards', () => {
  it('exposes every 7-day and 30-day count by label and shows a percentage at denominator three or more', () => {
    const summaries: MedicineSummaries = {
      seven: summary(7, 2, 1, 0, 67),
      thirty: summary(30, 20, 4, 6, 67),
    }
    render(<AdherenceSummaryCards summaries={summaries} />)

    const seven = screen.getByRole('region', { name: 'Last 7 days' })
    const thirty = screen.getByRole('region', { name: 'Last 30 days' })
    for (const card of [seven, thirty]) {
      expect(within(card).getAllByRole('term').map((term) => term.textContent)).toEqual([
        'Taken',
        'Skipped',
        'Not logged',
      ])
    }

    expect(count(7, 'taken')).toBe('2')
    expect(count(7, 'skipped')).toBe('1')
    expect(count(7, 'unlogged')).toBe('0')
    expect(count(30, 'taken')).toBe('20')
    expect(count(30, 'skipped')).toBe('4')
    expect(count(30, 'unlogged')).toBe('6')
    expect(within(seven).getByText('Not logged')).toBeInTheDocument()
    expect(within(seven).getByText('3 routine times passed')).toBeInTheDocument()

    expect(screen.getByTestId('adherence-7-percentage')).toHaveTextContent('67% of 3 routine times marked Taken')
    expect(screen.getByTestId('adherence-30-percentage')).toHaveTextContent('67% of 30 routine times marked Taken')
    expect(screen.getByText(/Factual counts from your personal logging/)).toBeInTheDocument()
  })

  it('omits the percentage from the DOM below three elapsed routine times and handles an empty period', () => {
    const summaries: MedicineSummaries = {
      seven: summary(7, 1, 1, 0, null),
      thirty: summary(30, 0, 0, 0, null),
    }
    const { container } = render(<AdherenceSummaryCards summaries={summaries} />)

    expect(screen.queryByTestId('adherence-7-percentage')).toBeNull()
    expect(screen.queryByTestId('adherence-30-percentage')).toBeNull()
    expect(container.textContent).not.toContain('%')
    expect(screen.getByText(/A percentage appears once at least 3 routine times have passed/)).toBeInTheDocument()
    expect(screen.getByText('No scheduled routine times have passed in this period yet.')).toBeInTheDocument()
    expect(count(30, 'unlogged')).toBe('0')
  })

  // Feature: phase-8-medical-care, rendering of the Property 3 projection (factual counts, threshold).
  // **Validates: Requirements 5.9, 5.10, 5.11, 13.7**
  it('renders supplied counts verbatim, the percentage only when present, and no interpretive wording', () => {
    const arbSummary = (days: 7 | 30) =>
      fc
        .tuple(fc.nat(60), fc.nat(60), fc.nat(60))
        .map(([taken, skipped, unlogged]) => {
          const elapsed = taken + skipped + unlogged
          return summary(days, taken, skipped, unlogged, elapsed >= 3 ? Math.round((taken / elapsed) * 100) : null)
        })

    fc.assert(
      fc.property(arbSummary(7), arbSummary(30), (seven, thirty) => {
        const { container, unmount } = render(<AdherenceSummaryCards summaries={{ seven, thirty }} />)
        try {
          for (const s of [seven, thirty]) {
            expect(count(s.days, 'taken')).toBe(String(s.taken))
            expect(count(s.days, 'skipped')).toBe(String(s.skipped))
            expect(count(s.days, 'unlogged')).toBe(String(s.unlogged))
            const pct = screen.queryByTestId(`adherence-${s.days}-percentage`)
            if (s.percentage === null) expect(pct).toBeNull()
            else expect(pct).toHaveTextContent(`${s.percentage}%`)
          }
          expect(container.textContent ?? '').not.toMatch(FORBIDDEN)
        } finally {
          unmount()
        }
      }),
      { numRuns: 100 },
    )
  })
})
