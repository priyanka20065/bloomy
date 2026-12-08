/**
 * Placeholder content for screens whose real data arrives in later phases.
 * Everything exported here is replaced by backend data (see README plan); nothing else should hold fake data.
 * All cycle and nutrition numbers are estimates, not medical advice.
 */
import { addDays, toISO } from '../lib/dates'
import type { PhaseKey } from '../lib/cycle'

/** A 28-day cycle whose last period started 13 days ago, so "today" is cycle day 14. */
export const SAMPLE_CYCLE = () => ({
  lastPeriodStart: toISO(addDays(new Date(), -13)),
  cycleLength: 28,
  periodLength: 5,
})

export const PHASE_TIP: Record<PhaseKey, { icon: string; text: string; bunny: string }> = {
  menstrual: {
    icon: 'spa',
    text: 'Energy is often lower now. Rest, warmth and iron-rich foods can feel good.',
    bunny: 'During your period, gentle movement and rest are a lovely choice. How are you feeling today?',
  },
  follicular: {
    icon: 'spa',
    text: 'Energy often rises in this phase. A good time for strength workouts and focused projects.',
    bunny: 'In your follicular phase, many people enjoy light strength training and leafy greens. How are you feeling today?',
  },
  ovulation: {
    icon: 'spa',
    text: 'Estrogen is typically near its peak around now. Often a high-energy window for strength and focus.',
    bunny: 'Around your estimated ovulation window, energy is often high. Try a strength session and cruciferous veggies. How are you feeling?',
  },
  luteal: {
    icon: 'spa',
    text: 'Energy may dip as the cycle winds down. Steady meals, magnesium-rich foods and sleep can help.',
    bunny: 'In the luteal phase, steady meals and early nights tend to help. How are you feeling today?',
  },
}

export const HOME_REMINDER = 'Remember your spearmint tea and a glass of water before lunch.'

export const SAMPLE_LIFESTYLE = {
  score: 92,
  note: 'Low GI breakfast logged • Supplements taken on time.',
  badge: 'Liver & insulin friendly',
  /** Shown instead of adge for users who did not choose Fatty liver. */
  neutralBadge: 'Gentle & balanced',
}


/** Supplements as the user set them up. No doses are shown; the app never suggests amounts. */
export const SAMPLE_SUPPLEMENTS = [
  { id: 'inositol', name: 'Myo-Inositol & Folic Acid', time: '8:00 AM', hour: 8, note: 'As prescribed' },
  { id: 'vitd', name: 'Vitamin D3 & Omega-3', time: '1:00 PM', hour: 13, note: 'With lunch • as prescribed' },
  { id: 'spearmint', name: 'Spearmint infusion', time: '8:30 PM', hour: 20, note: 'Evening wind-down' },
]

export const CHECKLIST_ITEMS = [
  { id: 'walk', title: 'Morning walk in sunshine (25 min)', hint: '🌿 A gentle way to start the day' },
  { id: 'water', title: 'Hydrate through the day', hint: '' },
  { id: 'gratitude', title: 'Evening gratitude voice diary', hint: '🎙️ 2 minutes before unwinding' },
]

export const SYMPTOM_CHIPS = [
  { id: 'flow', icon: 'opacity', label: 'Flow: None' },
  { id: 'energy', icon: 'bolt', label: 'Energy: High ✨' },
  { id: 'mood', icon: 'sentiment_satisfied', label: 'Mood: Optimistic 🌸' },
  { id: 'cramps', icon: 'healing', label: 'Cramps: Mild 1/5' },
  { id: 'skin', icon: 'face', label: 'Skin: Clear' },
  { id: 'bloating', icon: 'spa', label: 'Bloating: None' },
  { id: 'temp', icon: 'device_thermostat', label: 'Basal temp: 36.4°C' },
]

/** Days relative to today that already have a symptom log, for the ribbon dots. */
export const SAMPLE_LOGGED_OFFSETS = [-3, -2, -1]



export const SAMPLE_ANALYTICS = [
  { value: '28', label: 'Avg days', note: 'Typical cycle', color: 'text-primary' },
  { value: '5', label: 'Period days', note: 'Typical flow', color: 'text-on-surface' },
  { value: '6', label: 'Cycles', note: 'Logged', color: 'text-secondary' },
]

/** A pretend scan result. Real recognition arrives in Phase 5 Part B. */
export const SAMPLE_SCAN = {
  name: 'Avocado & Egg Sourdough',
  detail: 'w/ roasted chickpeas & microgreens',
  confidence: 98,
  kcal: 485,
  grade: 'A+',
  tags: 'Anti-inflammatory • Low GI',
  macros: [
    { label: 'Protein', note: '32%', value: 24, unit: '/75g', pct: 32, color: 'bg-primary-container' },
    { label: 'Carbs', note: '9g fiber 🌿', value: 38, unit: 'g', pct: 48, color: 'bg-tertiary-container' },
    { label: 'Good fats', note: 'Avocado', value: 22, unit: 'g', pct: 40, color: 'bg-secondary-fixed-dim' },
  ],
}



export const BUDDY_PROMPTS = [
  { text: 'Remember my doctor appointment on Thursday at 4 PM', dot: 'bg-primary' },
  { text: 'Remember to take my supplements before breakfast', dot: 'bg-tertiary' },
  { text: 'I felt bloated after eating dairy today', dot: 'bg-secondary' },
  { text: 'Remember my new project idea: herbal tea blends', dot: 'bg-primary-container' },
]

