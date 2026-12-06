import { addDays, daysBetween, parseISO } from './dates'

/** Everything here is a statistical estimate from the last period start and average lengths. Not medical advice. */
export interface CycleInput {
  lastPeriodStart: string
  cycleLength: number
  periodLength: number
}

export type PhaseKey = 'menstrual' | 'follicular' | 'ovulation' | 'luteal'

export interface CycleInfo {
  /** 1-based day of the current cycle */
  day: number
  cycleLength: number
  periodLength: number
  ovulationDay: number
  fertileStart: number
  fertileEnd: number
  phase: PhaseKey
  nextPeriod: Date
  daysToNextPeriod: number
}

export const PHASE_LABEL: Record<PhaseKey, string> = {
  menstrual: 'Menstrual',
  follicular: 'Follicular',
  ovulation: 'Estimated ovulation',
  luteal: 'Luteal',
}

export function phaseForDay(day: number, cycleLength: number, periodLength: number): PhaseKey {
  const ov = ovulationDayFor(cycleLength, periodLength)
  if (day <= periodLength) return 'menstrual'
  if (day >= ov - 1 && day <= ov + 1) return 'ovulation'
  return day < ov - 1 ? 'follicular' : 'luteal'
}

/** Luteal phase is assumed to be about 14 days, never earlier than two days after the period. */
export function ovulationDayFor(cycleLength: number, periodLength: number): number {
  return Math.max(periodLength + 2, cycleLength - 14)
}

export function cycleInfo(input: CycleInput, on: Date = new Date()): CycleInfo {
  const { cycleLength, periodLength } = input
  const elapsed = daysBetween(parseISO(input.lastPeriodStart), on)
  const day = ((elapsed % cycleLength) + cycleLength) % cycleLength + 1
  const ovulationDay = ovulationDayFor(cycleLength, periodLength)
  const daysToNextPeriod = cycleLength - day + 1
  return {
    day,
    cycleLength,
    periodLength,
    ovulationDay,
    fertileStart: ovulationDay - 5,
    fertileEnd: Math.min(cycleLength, ovulationDay + 1),
    phase: phaseForDay(day, cycleLength, periodLength),
    nextPeriod: addDays(on, daysToNextPeriod),
    daysToNextPeriod,
  }
}

/** Widths (percent, summing to 100) of the four phases, for the segmented bar. */
export function phaseWidths(cycleLength: number, periodLength: number): Record<PhaseKey, number> {
  const ov = ovulationDayFor(cycleLength, periodLength)
  const days = {
    menstrual: periodLength,
    follicular: Math.max(0, ov - 2 - periodLength),
    ovulation: 3,
    luteal: Math.max(0, cycleLength - (ov + 1)),
  }
  return {
    menstrual: (days.menstrual / cycleLength) * 100,
    follicular: (days.follicular / cycleLength) * 100,
    ovulation: (days.ovulation / cycleLength) * 100,
    luteal: (days.luteal / cycleLength) * 100,
  }
}

export const DIAL_RADIUS = 82
export const DIAL_CIRCUMFERENCE = 2 * Math.PI * DIAL_RADIUS

/** stroke-dasharray / stroke-dashoffset for an arc starting at startDay (1-based) and covering `days` days. */
export function dialArc(startDay: number, days: number, cycleLength: number): { dasharray: string; dashoffset: number } {
  const len = (days / cycleLength) * DIAL_CIRCUMFERENCE
  return {
    dasharray: `${len.toFixed(2)} ${DIAL_CIRCUMFERENCE.toFixed(2)}`,
    dashoffset: -((startDay - 1) / cycleLength) * DIAL_CIRCUMFERENCE,
  }
}

/**
 * Centre of the "today" node in the dial's own (pre-rotation) coordinates.
 * The svg is rotated -90deg in CSS so day 1 starts at 12 o'clock; the node sits mid-day on its arc.
 */
export function dialNode(day: number, cycleLength: number): { x: number; y: number } {
  const a = ((day - 0.5) / cycleLength) * 2 * Math.PI
  return { x: 100 + DIAL_RADIUS * Math.cos(a), y: 100 + DIAL_RADIUS * Math.sin(a) }
}
