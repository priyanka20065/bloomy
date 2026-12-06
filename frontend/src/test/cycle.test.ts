import { DIAL_CIRCUMFERENCE, DIAL_RADIUS, cycleInfo, dialArc, dialNode, phaseWidths } from '../lib/cycle'

describe('cycle dial maths', () => {
  it('sizes the period arc by days / cycle length', () => {
    const { dasharray, dashoffset } = dialArc(1, 5, 30)
    expect(Number(dasharray.split(' ')[0])).toBeCloseTo((5 / 30) * DIAL_CIRCUMFERENCE, 1)
    expect(dashoffset).toBeCloseTo(0)
  })

  it('offsets the fertile arc to its start day', () => {
    const { dashoffset } = dialArc(10, 6, 28)
    expect(dashoffset).toBeCloseTo(-(9 / 28) * DIAL_CIRCUMFERENCE, 5)
  })

  it('places the node mid-day on the circle', () => {
    // day 1 of a 4-day cycle: 1/8 of a turn
    const n = dialNode(1, 4)
    expect(n.x).toBeCloseTo(100 + DIAL_RADIUS * Math.cos(Math.PI / 4), 5)
    expect(n.y).toBeCloseTo(100 + DIAL_RADIUS * Math.sin(Math.PI / 4), 5)
    // day 2.5 of 4 is half a turn round: directly opposite the start
    const half = dialNode(2.5, 4)
    expect(half.x).toBeCloseTo(100 - DIAL_RADIUS, 5)
    expect(half.y).toBeCloseTo(100, 5)
    // always on the ring
    expect(Math.hypot(n.x - 100, n.y - 100)).toBeCloseTo(DIAL_RADIUS, 5)
  })

  it('derives day, phase and next period from the last period start', () => {
    const info = cycleInfo({ lastPeriodStart: '2025-03-01', cycleLength: 28, periodLength: 5 }, new Date(2025, 2, 14))
    expect(info.day).toBe(14)
    expect(info.phase).toBe('ovulation')
    expect(info.daysToNextPeriod).toBe(15)
    expect(info.fertileStart).toBe(9)
    // wraps into the next cycle
    expect(cycleInfo({ lastPeriodStart: '2025-03-01', cycleLength: 28, periodLength: 5 }, new Date(2025, 2, 30)).day).toBe(2)
  })

  it('phase widths sum to 100', () => {
    const w = phaseWidths(28, 5)
    expect(w.menstrual + w.follicular + w.ovulation + w.luteal).toBeCloseTo(100, 5)
  })
})
