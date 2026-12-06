import { useId } from 'react'

export const MEDICAL_HISTORY_SAFETY_NOTICE =
  'Bloomly is a personal organizer. It does not prescribe or diagnose. Follow the prescription or product label and your clinician’s advice.'

export const MEDICAL_HISTORY_SOURCE_NOTICE =
  'Entries are user-entered or profile-imported information. Bloomly does not verify them.'

export const MEDICAL_HISTORY_RECORD_NOTICE =
  'Medical History is not an official medical record or emergency medical ID.'

export const MEDICAL_HISTORY_EMERGENCY_NOTICE =
  'Do not rely on Bloomly data for urgent or emergency care.'

/** Page introduction and the fixed safety boundaries required for Medical History. */
export function MedicalHistoryIntroduction() {
  const noticeHeadingId = useId()

  return (
    <header className="flex min-w-0 flex-col gap-space-md">
      <div className="min-w-0">
        <h2 className="font-display-lg-mobile text-display-lg-mobile text-on-surface lg:text-display-lg">
          Medical History
        </h2>
        <p className="mt-1 break-words font-body-lg text-body-lg text-on-surface-variant">
          Personal health information you enter, organized in one place.
        </p>
      </div>

      <aside
        aria-labelledby={noticeHeadingId}
        className="min-w-0 rounded-3xl border border-primary-container bg-primary-fixed p-space-md sm:p-space-lg"
      >
        <h3
          id={noticeHeadingId}
          className="font-headline-sm text-headline-sm text-on-primary-fixed-variant"
        >
          About this organizer
        </h3>
        <div className="mt-space-sm flex min-w-0 flex-col gap-2 font-body-sm text-body-sm text-on-primary-fixed-variant">
          <p className="break-words">{MEDICAL_HISTORY_SOURCE_NOTICE}</p>
          <p className="break-words">{MEDICAL_HISTORY_SAFETY_NOTICE}</p>
          <p className="break-words">{MEDICAL_HISTORY_RECORD_NOTICE}</p>
          <p className="break-words font-label-lg text-label-lg">
            {MEDICAL_HISTORY_EMERGENCY_NOTICE}
          </p>
        </div>
      </aside>
    </header>
  )
}
