import { describe, expect, it } from 'vitest'
import { BUNNY_LINES, pickLine } from '../lib/bunny/lines'
import {
  BUNNY_STATES,
  STATE_DESCRIPTION,
  STATE_LABEL,
  accessibleName,
  isBunnyState,
} from '../lib/bunny/states'

describe('bunny states', () => {
  it('has 12 states with labels and distinct descriptions', () => {
    expect(BUNNY_STATES).toHaveLength(12)
    expect(new Set(BUNNY_STATES.map((s) => STATE_DESCRIPTION[s])).size).toBe(12)
    for (const s of BUNNY_STATES) expect(STATE_LABEL[s]).toBeTruthy()
  })

  it('recognises only known states', () => {
    expect(isBunnyState('periodSupport')).toBe(true)
    expect(isBunnyState('angry')).toBe(false)
    expect(isBunnyState(3)).toBe(false)
  })

  it('builds the accessible name and falls back to the default name', () => {
    expect(accessibleName('Bloom', 'drinking')).toBe('Bloom the bunny, drinking water')
    expect(accessibleName('  Mochi ', 'sleepy')).toBe('Mochi the bunny, feeling sleepy')
    expect(accessibleName('   ', 'happy')).toBe('Bloom the bunny, feeling happy')
  })
})

describe('bunny lines', () => {
  it('has 2 or 3 lines per state, each at most 120 characters', () => {
    for (const s of BUNNY_STATES) {
      const lines = BUNNY_LINES[s]
      expect(lines.length).toBeGreaterThanOrEqual(2)
      expect(lines.length).toBeLessThanOrEqual(3)
      for (const l of lines) expect(l.length).toBeLessThanOrEqual(120)
    }
  })

  it('keeps period support lines free of medical terms', () => {
    const medical = /medic|pill|tablet|dose|dosage|mg\b|ibuprofen|paracetamol|painkiller|diagnos|treat|prescri|doctor|symptom/i
    for (const l of BUNNY_LINES.periodSupport) expect(l).not.toMatch(medical)
  })

  it('picks a line using the rng', () => {
    const lines = BUNNY_LINES.happy
    expect(pickLine('happy', () => 0)).toBe(lines[0])
    expect(pickLine('happy', () => 0.999)).toBe(lines[lines.length - 1])
    expect(lines).toContain(pickLine('happy'))
  })
})
