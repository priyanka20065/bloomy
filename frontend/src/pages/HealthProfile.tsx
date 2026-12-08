/**
 * Health profile at /settings/health-profile. The same alphabetical condition chips as onboarding
 * (None is exclusive, Other takes up to 60 characters) saved with the profile update the onboarding
 * uses (`PATCH /api/me/profile` through `patchProfile`), so the auth user updates and the hubs shown
 * for the chosen conditions change straight away. Saving needs health data consent, as in onboarding.
 */
import { useEffect, useRef, useState } from 'react'
import { Toggle } from '../components/onboarding/controls'
import { Chip } from '../components/ui/Chip'
import { TextInput } from '../components/ui/TextInput'
import { useToast } from '../components/ui/Toast'
import { useProfile } from '../lib/auth'
import { conditionChoices, conditionsForSex, draftFromProfile, goalsForSex } from '../lib/onboarding'
import type { Sex } from '../lib/sex'
import { SexChips } from '../components/onboarding/SexChips'

export const OTHER_MAX_LENGTH = 60

export const HEALTH_PROFILE_COPY = Object.freeze({
  title: 'Health profile',
  intro: 'Choose the conditions you want Bloomly to show pages for. You can change this whenever you like.',
  groupLabel: 'Health conditions',
  other: 'Other (optional)',
  consent: 'I agree Bloomly can store my health information to personalise my experience. I can delete it anytime.',
  consentNote: 'Health information is not stored right now. Turn this on to choose conditions.',
  keepNote: 'Logs you already saved stay in your account if you remove a condition.',
  save: 'Save',
  saving: 'Saving',
  saved: 'Your health profile is saved.',
  failure: 'We could not save your health profile. Your choices are still here.',
  tooLong: 'Keep this to 60 characters or fewer.',
})

const toggleIn = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])

const SAVE_BUTTON =
  'min-h-11 min-w-11 self-start rounded-full bg-primary px-space-lg font-label-lg text-label-lg text-on-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60'

export function HealthProfile() {
  const toast = useToast()
  const { profile, patchProfile } = useProfile()
  const initial = useRef(draftFromProfile(profile))
  const [consent, setConsent] = useState(initial.current.consent)
  const [conditions, setConditions] = useState<string[]>(initial.current.conditions)
  const [other, setOther] = useState(initial.current.otherCondition)
  const [sex, setSex] = useState<Sex | ''>(initial.current.sex)
  const [pending, setPending] = useState(false)
  const [announcement, setAnnouncement] = useState('')
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const off = !consent
  const otherOn = conditions.includes('Other')
  const tooLong = otherOn && other.trim().length > OTHER_MAX_LENGTH
  const error = tooLong ? HEALTH_PROFILE_COPY.tooLong : undefined

  const pick = (c: string) => {
    setAnnouncement('')
    setConditions((cur) => (c === 'None' ? (cur.includes('None') ? [] : ['None']) : toggleIn(cur.filter((x) => x !== 'None'), c)))
  }

  const pickSex = async (next: Sex | '') => {
    const previous = sex
    setAnnouncement('')
    setSex(next)
    setConditions((cur) => conditionsForSex(cur, next))
    try {
      const goals = goalsForSex(profile.goals, next)
      await patchProfile(goals.length === profile.goals.length ? { sex: next || null } : { sex: next || null, goals })
    } catch {
      if (mounted.current) setSex(previous)
      toast.show(HEALTH_PROFILE_COPY.failure, 'error')
    }
  }

  const onSave = async () => {
    if (pending || off || tooLong) return
    const list = conditionsForSex(conditions, sex).filter((c) => c !== 'Other')
    const text = other.trim()
    if (otherOn && text) list.push(text)
    setPending(true)
    setAnnouncement('')
    try {
      // Same keys onboarding step 5 writes; allergies and medicines are left as they are.
      await patchProfile({ consent: { healthData: true, at: new Date().toISOString() }, conditions: list })
      if (mounted.current) setAnnouncement(HEALTH_PROFILE_COPY.saved)
    } catch {
      toast.show(HEALTH_PROFILE_COPY.failure, 'error')
    } finally {
      if (mounted.current) setPending(false)
    }
  }

  return (
    <section aria-labelledby="health-profile-heading" className="flex min-w-0 flex-col gap-space-lg">
      <div className="flex min-w-0 flex-col gap-1">
        <h2
          id="health-profile-heading"
          className="break-words font-display-lg-mobile text-display-lg-mobile text-on-surface lg:text-display-lg"
        >
          {HEALTH_PROFILE_COPY.title}
        </h2>
        <p className="break-words font-body-lg text-body-lg text-on-surface-variant">{HEALTH_PROFILE_COPY.intro}</p>
      </div>
      <SexChips value={sex} onChange={(next) => void pickSex(next)} />
      <Toggle checked={consent} onChange={setConsent} label={HEALTH_PROFILE_COPY.consent} />
      {off && <p className="break-words font-body-md text-body-md text-on-surface-variant">{HEALTH_PROFILE_COPY.consentNote}</p>}
      <fieldset disabled={off} className="flex min-w-0 flex-col gap-space-md border-0 p-0">
        <legend className="mb-1.5 font-label-lg text-label-lg text-on-surface">{HEALTH_PROFILE_COPY.groupLabel}</legend>
        <div role="group" aria-label={HEALTH_PROFILE_COPY.groupLabel} className="flex flex-wrap gap-2">
          {conditionChoices(sex).map((c) => (
            <Chip key={c} accent="lavender" selected={conditions.includes(c)} disabled={off} className="min-h-11" onClick={() => pick(c)}>
              {c}
            </Chip>
          ))}
        </div>
        {otherOn && (
          <TextInput
            label={HEALTH_PROFILE_COPY.other}
            value={other}
            maxLength={OTHER_MAX_LENGTH}
            disabled={off}
            error={error}
            onChange={(e) => {
              setAnnouncement('')
              setOther(e.target.value)
            }}
          />
        )}
      </fieldset>
      <p className="break-words font-body-md text-body-md text-on-surface-variant">{HEALTH_PROFILE_COPY.keepNote}</p>
      <button type="button" disabled={pending || off || tooLong} onClick={() => void onSave()} className={SAVE_BUTTON}>
        {pending ? HEALTH_PROFILE_COPY.saving : HEALTH_PROFILE_COPY.save}
      </button>
      <p role="status" aria-live="polite" aria-atomic="true" className="break-words font-body-md text-body-md text-on-surface">
        {announcement}
      </p>
    </section>
  )
}
