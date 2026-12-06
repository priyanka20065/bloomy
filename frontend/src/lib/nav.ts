import type { Accent } from '../components/ui/accents'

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
      { slug: 'pcos-hub', title: 'PCOS Hub', icon: 'hub', subtitle: 'Symptoms & lifestyle', accent: 'lavender', phase: 4 },
      { slug: 'fatty-liver-hub', title: 'Fatty Liver Hub', icon: 'vital_signs', subtitle: 'Liver-friendly habits', accent: 'sage', phase: 4 },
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

export function findModule(tab: string, slug: string): ModuleDef | undefined {
  return HUBS[tab as HubDef['tab']]?.modules.find((m) => m.slug === slug)
}

/**
 * Title + whether to show a back button for the header, derived from the path. `backTo` is the back
 * target when it is not the path's first segment: /settings has no page, so Reminders goes back Home.
 */
export function headerFor(pathname: string): { title: string; back: boolean; backTo?: string } {
  const [, tab, slug] = pathname.split('/')
  if (tab === 'settings' && slug === 'reminders') return { title: 'Reminders', back: true, backTo: '/' }
  if (tab === 'settings' && slug === 'feedback') return { title: 'Send feedback', back: true, backTo: '/' }
  if (slug) return { title: findModule(tab, slug)?.title ?? 'Bloomly', back: true }
  const item = NAV_ITEMS.find((n) => n.to === (tab ? `/${tab}` : '/'))
  return { title: item?.title ?? 'Bloomly', back: false }
}
