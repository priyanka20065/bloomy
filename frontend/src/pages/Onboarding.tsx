import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Confetti } from '../components/onboarding/controls'
import { bunnySays, StepBody } from '../components/onboarding/OnboardingSteps'
import { BunnyAvatar } from '../components/ui/BunnyAvatar'
import { Icon } from '../components/ui/Icon'
import { PillButton } from '../components/ui/PillButton'
import { SpeechBubble } from '../components/ui/SpeechBubble'
import { ApiError } from '../lib/api'
import { useAuth, useProfile } from '../lib/auth'
import { cn } from '../lib/cn'
import { cycleFeaturesEnabled } from '../lib/sex'
import {
  draftFromProfile,
  nextStep,
  prevStep,
  OPTIONAL_STEPS,
  payloadForStep,
  startStep,
  TOTAL_STEPS,
  validateStep,
  type Draft,
  type Errors,
} from '../lib/onboarding'

const TITLES = [
  'Welcome to Bloomly',
  'Meet your bunny companion',
  'Your wellness goals',
  'About you',
  'Health information',
  'Your menstrual cycle',
  'Your daily routine',
  'Notifications',
  'Customize your bunny',
  'All set!',
]

export function Onboarding() {
  const { user } = useAuth()
  const { profile, patchProfile } = useProfile()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [step, setStepState] = useState(() => {
    const start = startStep(params.get('step'), profile.onboardingStep)
    // The cycle step does not exist for male users, so a direct ?step=6 landing opens step 7.
    return start === 6 && !cycleFeaturesEnabled(profile) ? 7 : start
  })
  const [draft, setDraft] = useState<Draft>(() => draftFromProfile(profile))
  const [errors, setErrors] = useState<Errors>({})
  const [saving, setSaving] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)

  const goTo = (n: number) => {
    setStepState(n)
    setErrors({})
    setServerError(null)
    setParams({ step: String(n) }, { replace: true })
    document.querySelector('main')?.scrollIntoView?.()
  }
  const set = (patch: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...patch }))
    setErrors((e) => {
      const next = { ...e }
      for (const k of Object.keys(patch)) delete next[k as keyof Draft]
      return next
    })
  }

  const save = async (payload: Record<string, unknown>, next: number, done = false) => {
    setSaving(true)
    setServerError(null)
    try {
      await patchProfile({ ...payload, onboardingStep: next, ...(done ? { onboardingCompleted: true } : {}) })
      if (done) navigate('/', { replace: true })
      else goTo(next)
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  const onContinue = () => {
    const found = validateStep(step, draft)
    if (Object.keys(found).length > 0) {
      setErrors(found)
      return
    }
    const last = step === TOTAL_STEPS
    void save(payloadForStep(step, draft), last ? TOTAL_STEPS : nextStep(step, draft.sex), last)
  }
  const onSkip = () => void save({}, nextStep(step, draft.sex))

  const optional = OPTIONAL_STEPS.includes(step)
  const name = draft.bunnyName.trim() || 'Bloom'

  return (
    <div className="min-h-screen bg-gradient-to-br from-blush via-cream to-lavender lg:flex lg:items-center lg:justify-center lg:p-8">
      {step === TOTAL_STEPS && <Confetti />}
      <div className="relative mx-auto flex min-h-screen w-full max-w-[640px] flex-col bg-surface-container-lowest/80 backdrop-blur-sm lg:min-h-0 lg:rounded-3xl lg:border lg:border-hairline lg:shadow-glow-lg">
        <header className="px-margin pb-2 pt-[calc(1rem+env(safe-area-inset-top,0px))] lg:px-8 lg:pt-8">
          <div
            role="progressbar"
            aria-label={`Step ${step} of ${TOTAL_STEPS}`}
            aria-valuemin={1}
            aria-valuemax={TOTAL_STEPS}
            aria-valuenow={step}
            className="flex items-center justify-center gap-1.5"
          >
            {Array.from({ length: TOTAL_STEPS }, (_, i) => (
              <span
                key={i}
                aria-hidden="true"
                className={cn(
                  'h-2.5 rounded-full transition-all',
                  i + 1 === step ? 'w-6 bg-primary' : i + 1 < step ? 'w-2.5 bg-primary-container' : 'w-2.5 bg-surface-container-highest',
                )}
              />
            ))}
          </div>
          <p className="mt-2 text-center font-label-md text-label-md text-on-surface-variant">
            Step {step} of {TOTAL_STEPS}
          </p>
        </header>

        <main className="flex flex-1 flex-col gap-space-md px-margin pb-space-lg pt-space-sm lg:px-8">
          <div className="flex items-start gap-3.5">
            <BunnyAvatar size="md" halo />
            <SpeechBubble title={name}>{bunnySays(step, draft)}</SpeechBubble>
          </div>
          <h1 className="font-headline-lg text-headline-lg text-on-surface">{TITLES[step - 1]}</h1>
          <StepBody step={step} draft={draft} errors={errors} set={set} userName={user?.name ?? ''} />
          {serverError && (
            <div role="alert" className="flex items-start gap-2 rounded-2xl bg-error-container/70 px-4 py-3 text-on-error-container">
              <Icon name="favorite" className="mt-0.5 text-[18px]" />
              <p className="font-body-md text-body-md">{serverError}</p>
            </div>
          )}
        </main>

        <footer className="sticky bottom-0 z-20 flex items-center gap-2 border-t border-hairline bg-surface/90 px-margin py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] backdrop-blur-md lg:rounded-b-3xl lg:px-8">
          {step > 1 && (
            <PillButton variant="ghost" icon="arrow_back" disabled={saving} onClick={() => goTo(prevStep(step, draft.sex))}>
              Back
            </PillButton>
          )}
          <span className="flex-1" />
          {optional && (
            <button type="button" disabled={saving} onClick={onSkip} className="rounded-full px-3 py-2 font-label-lg text-label-lg text-secondary hover:bg-blush disabled:opacity-60">
              Skip
            </button>
          )}
          <PillButton variant="primary" disabled={saving} onClick={onContinue} className="!px-6 !py-3">
            {saving ? 'Saving…' : step === 1 ? 'Let’s begin' : step === TOTAL_STEPS ? 'Enter my sanctuary' : 'Continue'}
          </PillButton>
        </footer>
      </div>
    </div>
  )
}
