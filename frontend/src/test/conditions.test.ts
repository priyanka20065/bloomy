import { describe, expect, it } from 'vitest'
import { CONDITION_OPTIONS, chosenConditionIds, conditionIdFor, isConditionChosen } from '../lib/conditions'
import { CONDITIONS } from '../lib/onboarding'
import { parseProfile } from '../lib/profile'

describe('condition catalogue', () => {
  it('is sorted alphabetically with the agreed ids and slugs', () => {
    const labels = CONDITION_OPTIONS.map((o) => o.label)
    expect(labels).toEqual(['Anaemia', 'Diabetes', 'Fatty liver', 'High blood pressure', 'Migraine', 'PCOS', 'Thyroid'])
    expect(CONDITION_OPTIONS.map((o) => o.id)).toEqual(['anaemia', 'diabetes', 'liver', 'bp', 'migraine', 'pcos', 'thyroid'])
    expect(CONDITION_OPTIONS.map((o) => o.slug)).toEqual([
      'anaemia-hub', 'diabetes-hub', 'fatty-liver-hub', 'blood-pressure-hub', 'migraine-hub', 'pcos-hub', 'thyroid-hub',
    ])
    expect(CONDITION_OPTIONS.find((o) => o.id === 'thyroid')?.title).toBe('Thyroid Hub')
  })

  it('onboarding chips are the same labels then None and Other', () => {
    expect(CONDITIONS).toEqual([...CONDITION_OPTIONS.map((o) => o.label), 'None', 'Other'])
  })
})

describe('conditionIdFor', () => {
  it.each([
    ['PCOD', 'pcos'], ['  pcos ', 'pcos'], ['Fatty Liver', 'liver'], ['NAFLD', 'liver'], ['fatty   liver', 'liver'],
    ['Hypothyroid', 'thyroid'], ['hyperthyroid', 'thyroid'], ['BP', 'bp'], ['Hypertension', 'bp'],
    ['High blood pressure', 'bp'], ['Anemia', 'anaemia'], ['Anaemia', 'anaemia'], ['MIGRAINE', 'migraine'], ['Diabetes', 'diabetes'],
  ])('%s -> %s', (text, id) => expect(conditionIdFor(text)).toBe(id))

  it('returns undefined for None, Other, free text and non-strings', () => {
    for (const v of ['None', 'Other', 'Asthma', '', '   ', 42, null, undefined]) expect(conditionIdFor(v)).toBeUndefined()
  })
})

describe('chosen helpers', () => {
  it('returns chosen ids in catalogue order without duplicates', () => {
    expect(chosenConditionIds({ conditions: ['Thyroid', 'PCOD', 'pcos', 'Asthma'] })).toEqual(['pcos', 'thyroid'])
  })

  it('handles missing profiles and conditions', () => {
    expect(chosenConditionIds(undefined)).toEqual([])
    expect(chosenConditionIds(null)).toEqual([])
    expect(chosenConditionIds({})).toEqual([])
    expect(chosenConditionIds({ conditions: ['None'] })).toEqual([])
  })

  it('isConditionChosen reflects the profile', () => {
    const p = { conditions: ['Diabetes'] }
    expect(isConditionChosen(p, 'diabetes')).toBe(true)
    expect(isConditionChosen(p, 'pcos')).toBe(false)
  })

  it('still matches strings stored by older profiles, through parseProfile', () => {
    const old = parseProfile({ goals: [], conditions: ['PCOS', 'Fatty liver', 'Thyroid', 'Diabetes', 'Anaemia', 7] })
    expect(chosenConditionIds(old)).toEqual(['anaemia', 'diabetes', 'liver', 'pcos', 'thyroid'])
    expect(chosenConditionIds(parseProfile({ conditions: 'PCOS' }))).toEqual([])
  })
})
