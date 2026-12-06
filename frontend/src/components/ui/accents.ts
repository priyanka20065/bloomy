export type Accent = 'rose' | 'plum' | 'sage' | 'peach' | 'lavender' | 'mist'

/** Pastel badge background + icon color per accent. Only token colors. */
export const ACCENT_CLASSES: Record<Accent, string> = {
  rose: 'bg-primary-fixed text-primary',
  plum: 'bg-secondary-fixed text-secondary',
  sage: 'bg-tertiary-fixed text-tertiary',
  peach: 'bg-peach text-primary',
  lavender: 'bg-lavender text-secondary',
  mist: 'bg-mist text-on-surface-variant',
}

export const ACCENT_ORDER: Accent[] = ['rose', 'plum', 'sage', 'peach', 'lavender', 'mist']
