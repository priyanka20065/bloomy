import type { Accent } from '../components/ui/accents'
import { CONDITION_OPTIONS, chosenConditionIds, type ConditionId } from './conditions'
import { cycleFeaturesEnabled } from './sex'

export interface NavItem {
  to: string
  label: string
  icon: string
  title: string
  end?: boolean
}

export const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Home', icon: 'potted_plant', title: 'Home', end: true },
  { to: '/health', label: 'Health', icon: 'ecg_heart', title: 'Health' },
  { to: '/nutrition', label: 'Nutrition', icon: 'nutrition', title: 'Nutrition' },
  { to: '/life', label: 'My Life', icon: 'menu_book', title: 'My Life' },
  { to: '/buddy', label: 'AI Buddy', icon: 'cruelty_free', title: 'AI Buddy' },
]

export interface ModuleDef {
  slug: string
  title: string
  icon: string
  subtitle: string
  accent: Accent
  phase: number
}

export interface HubDef {
  tab: 'health' | 'nutrition' | 'life' | 'buddy'
  headline: string
  description: string
  modules: ModuleDef[]
}

export const HUBS: Record<HubDef['tab'], HubDef> = {
  health: {
    tab: 'health',
    headline: 'Your body, understood',
    description: 'Track your cycle, symptoms, sleep and care routines in one gentle place.',
    modules: [
      { slug: 'period-tracker', title: 'Period Tracker', icon: 'calendar_month', subtitle: 'Cycle & predictions', accent: 'rose', phase: 4 },
      { slug: 'mood', title: 'Mood & Journal', icon: 'mood', subtitle: 'Feelings & reflections', accent: 'lavender', phase: 6 },
      { slug: 'sleep', title: 'Sleep', icon: 'bedtime', subtitle: 'Rest & rhythm', accent: 'mist', phase: 6 },
      { slug: 'fitness', title: 'Fitness', icon: 'fitness_center', subtitle: 'Move with your cycle', accent: 'peach', phase: 6 },
      { slug: 'medical-history', title: 'Medical History', icon: 'clinical_notes', subtitle: 'Your health story', accent: 'plum', phase: 8 },
      { slug: 'medicines', title: 'Medicines', icon: 'medication', subtitle: 'Supplements & reminders', accent: 'rose', phase: 8 },
    ],
  },
  nutrition: {
    tab: 'nutrition',
    headline: 'Nourish gently',
    description: 'Log meals, water and see how food supports your day. Numbers are estimates.',
    modules: [
      { slug: 'food-scanner', title: 'Food Scanner', icon: 'photo_camera', subtitle: 'Snap a meal', accent: 'rose', phase: 5 },
      { slug: 'meal-diary', title: 'Meal Diary', icon: 'restaurant', subtitle: 'What you ate', accent: 'peach', phase: 5 },
      { slug: 'hydration', title: 'Hydration', icon: 'water_drop', subtitle: 'Sip by sip', accent: 'mist', phase: 5 },
      { slug: 'nutrition-insights', title: 'Nutrition Insights', icon: 'insights', subtitle: 'Gentle patterns', accent: 'sage', phase: 5 },
    ],
  },
  life: {
    tab: 'life',
    headline: 'A life in full bloom',
    description: 'Notes, plans, habits and private moments, all in your own sanctuary.',
    modules: [
      { slug: 'notes', title: 'Notes', icon: 'sticky_note_2', subtitle: 'Thoughts & lists', accent: 'peach', phase: 7 },
      { slug: 'tasks', title: 'Tasks', icon: 'checklist_rtl', subtitle: 'Small steps', accent: 'sage', phase: 7 },
      { slug: 'weekly-planner', title: 'Weekly Planner', icon: 'event_note', subtitle: 'Plan your week', accent: 'lavender', phase: 9 },
      { slug: 'voice-diary', title: 'Voice Diary', icon: 'mic', subtitle: 'Say it out loud', accent: 'rose', phase: 6 },
      { slug: 'habit-garden', title: 'Habit Garden', icon: 'local_florist', subtitle: 'Grow your habits', accent: 'sage', phase: 7 },
      { slug: 'private-vault', title: 'Private Vault', icon: 'lock', subtitle: 'Just for you', accent: 'plum', phase: 8 },
      { slug: 'appointments', title: 'Appointments', icon: 'event_available', subtitle: 'Visits & reminders', accent: 'mist', phase: 7 },
      { slug: 'partner', title: 'Partner', icon: 'favorite', subtitle: 'Share & stay close', accent: 'rose', phase: 7 },
    ],
  },
  buddy: {
    tab: 'buddy',
    headline: 'Your little companion',
    description: 'Chat, check in and make your bunny your own.',
    modules: [
      { slug: 'chat', title: 'Chat', icon: 'chat_bubble', subtitle: 'Talk to Bunny', accent: 'rose', phase: 9 },
      { slug: 'voice-assistant', title: 'Voice Assistant', icon: 'record_voice_over', subtitle: 'Hands-free help', accent: 'lavender', phase: 9 },
      { slug: 'remember-this', title: 'Remember This', icon: 'bookmark_heart', subtitle: 'Bunny keeps it safe', accent: 'peach', phase: 9 },
      { slug: 'character-customization', title: 'Character Customization', icon: 'palette', subtitle: 'Dress your bunny', accent: 'plum', phase: 3 },
      { slug: 'daily-check-in', title: 'Daily Check-in', icon: 'favorite', subtitle: 'How are you today?', accent: 'sage', phase: 9 },
    ],
  },
}

/**
 * Conditions that have a hub page and route. A condition missing here has no module, no route
 * and no header title even when a profile chose it.
 */
export const CONDITION_HUBS_AVAILABLE: ReadonlySet<ConditionId> = new Set<ConditionId>(['pcos', 'liver', 'thyroid', 'diabetes', 'anaemia', 'bp', 'migraine'])

const CONDITION_SUBTITLES: Record<ConditionId, string> = {
  anaemia: 'Energy & iron-rich habits',
  diabetes: 'Daily habits & readings',
  liver: 'Liver-friendly habits',
  bp: 'Daily habits & readings',
  migraine: 'Triggers & headache days',
  pcos: 'Symptoms & lifestyle',
  thyroid: 'Energy, mood & routines',
}

/** Health module for one condition, in catalogue order. */
const CONDITION_MODULES: readonly (ModuleDef & { id: ConditionId })[] = CONDITION_OPTIONS.map((o) => ({
  id: o.id,
  slug: o.slug,
  title: o.title,
  icon: o.icon,
  subtitle: CONDITION_SUBTITLES[o.id],
  accent: o.accent,
  phase: 4,
}))

interface ProfileWithConditions {
  conditions?: readonly unknown[] | null
  sex?: string | null
}

/**
 * Health modules for a profile: the static modules plus one module per chosen condition that has a
 * hub page (`CONDITION_HUBS_AVAILABLE`), in catalogue order, right after the Period Tracker.
 */
export function healthModulesFor(profile: ProfileWithConditions | null | undefined): ModuleDef[] {
  const chosen = new Set(chosenConditionIds(profile))
  const condition = CONDITION_MODULES.filter((m) => chosen.has(m.id) && CONDITION_HUBS_AVAILABLE.has(m.id)).map(
    ({ id: _id, ...mod }) => mod,
  )
  const [first, ...rest] = HUBS.health.modules
  // The Period Tracker is a cycle feature, so it is left out for male profiles.
  if (cycleFeaturesEnabled(profile)) return [first, ...condition, ...rest]
  // The Fitness subtitle mentions the cycle, so male profiles get a neutral one.
  return [...condition, ...rest.map((m) => (m.slug === 'fitness' ? { ...m, subtitle: 'Move your way' } : m))]
}

/** Condition whose hub lives at /health/<slug>, or undefined for every other slug. */
export function conditionForSlug(slug: string | undefined): ConditionId | undefined {
  return CONDITION_OPTIONS.find((o) => o.slug === slug)?.id
}

/** Condition hub id for a /health/<slug> pathname, or undefined when the path is not a condition hub. */
export function conditionHubForPath(pathname: string): ConditionId | undefined {
  const [, tab, slug] = pathname.split('/')
  return tab === 'health' ? conditionForSlug(slug) : undefined
}

/** Static modules only; condition hub modules come from `healthModulesFor`. */
export function findModule(tab: string, slug: string): ModuleDef | undefined {
  return HUBS[tab as HubDef['tab']]?.modules.find((m) => m.slug === slug)
}

const PARTNER_HOME = '/life/partner'
const PARTNER_CATEGORY_TITLES: Readonly<Record<string, string>> = {
  mood: 'Mood',
  cycle: 'Period and cycle',
  water: 'Water',
  steps: 'Steps',
  tasks: 'Tasks',
}

/** Full-height screens that hide the bottom navigation (the partner Messages screen). */
export const isImmersiveRoute = (pathname: string): boolean => pathname.replace(/\/+$/, '') === '/life/partner/messages'

/**
 * Title + whether to show a back button for the header, derived from the path. `backTo` is the back
 * target when it is not the path's first segment: /settings has no page, so Reminders goes back Home.
 */
export function headerFor(
  pathname: string,
  chosen?: readonly ConditionId[],
  cycleEnabled = true,
): { title: string; back: boolean; backTo?: string } {
  const [, tab, slug] = pathname.split('/')
  const hubId = conditionHubForPath(pathname)
  if (hubId) {
    // A condition hub the user did not choose (or that has no page yet) is not found, so the header
    // and document title are the generic NotFound ones and never name the condition.
    const visible = CONDITION_HUBS_AVAILABLE.has(hubId) && (chosen === undefined || chosen.includes(hubId))
    const mod = CONDITION_MODULES.find((m) => m.id === hubId)
    return { title: visible && mod ? mod.title : 'Bloomly', back: true }
  }
  if (tab === 'settings' && slug === 'reminders') return { title: 'Reminders', back: true, backTo: '/' }
  if (tab === 'settings' && slug === 'health-profile') return { title: 'Health profile', back: true, backTo: '/' }
  if (tab === 'settings' && slug === 'feedback') return { title: 'Send feedback', back: true, backTo: '/' }
  // Cycle pages are not found for male profiles, so the title never names the Period Tracker.
  if (tab === 'health' && slug === 'period-tracker' && !cycleEnabled) return { title: 'Bloomly', back: true }
  if (tab === 'life' && slug === 'partner') {
    const [, , , sub, category] = pathname.split('/')
    if (sub === 'messages') return { title: 'Messages', back: true, backTo: PARTNER_HOME }
    if (sub === 'settings') return { title: 'Partner settings', back: true, backTo: PARTNER_HOME }
    if (sub === 'view' && category && Object.prototype.hasOwnProperty.call(PARTNER_CATEGORY_TITLES, category)) {
      return { title: PARTNER_CATEGORY_TITLES[category], back: true, backTo: PARTNER_HOME }
    }
  }
  if (slug) return { title: findModule(tab, slug)?.title ?? 'Bloomly', back: true }
  const item = NAV_ITEMS.find((n) => n.to === (tab ? `/${tab}` : '/'))
  return { title: item?.title ?? 'Bloomly', back: false }
}
