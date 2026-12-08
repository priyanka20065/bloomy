// Feature: condition-hubs, Property 1: Visible hubs equal chosen conditions
import fc from 'fast-check'
import { describe, it } from 'vitest'
import { CONDITION_OPTIONS, chosenConditionIds, conditionIdFor } from '../lib/conditions'
import { parseProfile } from '../lib/profile'

const KNOWN = [
  ...CONDITION_OPTIONS.map((o) => o.label),
  'PCOD', 'NAFLD', 'Hypothyroid', 'Hyperthyroid', 'BP', 'Hypertension', 'Anemia',
]
const stored = fc.oneof(
  fc.constantFrom(...KNOWN).chain((s) => fc.constantFrom(s, s.toUpperCase(), s.toLowerCase(), `  ${s} `)),
  fc.constantFrom('None', 'Other', 'Asthma', 'Eczema', ''),
  fc.string({ maxLength: 20 }),
)

describe('Property 1: Visible hubs equal chosen conditions', () => {
  /** **Validates: Requirements 2.1** */
  it('visible hub ids are exactly the matched ids, in catalogue order', () => {
    fc.assert(
      fc.property(fc.array(stored, { maxLength: 12 }), (conditions) => {
        const expected = new Set(conditions.map((c) => conditionIdFor(c)).filter((x) => x !== undefined))
        const visible = chosenConditionIds(parseProfile({ goals: [], conditions }))
        const ordered = CONDITION_OPTIONS.map((o) => o.id).filter((id) => expected.has(id))
        return visible.length === new Set(visible).size && visible.join() === ordered.join()
      }),
      { numRuns: 150 },
    )
  })
})
