import type { HistorySource } from '../../lib/medicalHistory'

export const HISTORY_SOURCE_LABELS: Readonly<Record<HistorySource, string>> = Object.freeze({
  user_entered: 'User-entered information',
  profile_import: 'Profile-imported information',
})

export interface HistorySourceLabelProps {
  source: HistorySource
}

/** Visible provenance text. It identifies origin without suggesting clinical confirmation. */
export function HistorySourceLabel({ source }: HistorySourceLabelProps) {
  const label = HISTORY_SOURCE_LABELS[source]

  return (
    <span
      data-history-source={source}
      aria-label={`Source: ${label}`}
      className={`max-w-full break-words rounded-full px-3 py-1 font-label-md text-label-md ${
        source === 'user_entered'
          ? 'bg-tertiary-fixed text-on-tertiary-fixed-variant'
          : 'bg-primary-fixed text-on-primary-fixed-variant'
      }`}
    >
      {label}
    </span>
  )
}
