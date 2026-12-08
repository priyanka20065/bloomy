import { cn } from '../../lib/cn'
import { cycleFeaturesEnabled } from '../../lib/sex'
import { todayISO } from '../../lib/dates'
import {
  ACCESSORIES,
  BACKGROUNDS,
  conditionChoices,
  conditionsForSex,
  goalChoices,
  goalsForSex,
  NOTIFICATION_LABELS,
  OUTFITS,
  type Draft,
  type Errors,
} from '../../lib/onboarding'
import { ACTIVITY_LEVELS, NOTIFICATION_KEYS, type ActivityLevel } from '../../lib/profile'
import { BunnyPreview } from '../ui/BunnyPreview'
import { Chip } from '../ui/Chip'
import { Icon } from '../ui/Icon'
import { TextInput } from '../ui/TextInput'
import { SexChips } from './SexChips'
import { Stepper, TagInput, Toggle, Why } from './controls'

export interface StepProps {
  step: number
  draft: Draft
  errors: Errors
  set: (patch: Partial<Draft>) => void
  userName: string
}

/** What the bunny says at the top of each step. */
export function bunnySays(step: number, d: Draft): string {
  const n = d.bunnyName.trim() || 'Bloom'
  switch (step) {
    case 1: return 'Hi, I’m your Bloomly bunny! I’ll help you look after your body and your day, one gentle step at a time.'
    case 2: return 'First things first: what should you call me?'
    case 3: return `Lovely to meet you! What would you like ${n} to help you with? Pick as many as you like.`
    case 4: return 'Tell me a little about you. Every answer here is optional, and you can change it later.'
    case 5: return 'This part is private and optional. Only share what feels comfortable.'
    case 6: return 'A rough idea of your cycle helps me estimate things like your phase. They are only estimates.'
    case 7: return 'Now your day-to-day rhythm, so my reminders land at kind times.'
    case 8: return 'Which gentle nudges would you like? You are in charge of how often I speak up.'
    case 9: return `Let’s make ${n} yours. Try an outfit, an accessory and a backdrop.`
    default: return 'You did it! Everything is saved. Your sanctuary is ready.'
  }
}

/** Notification switches offered for a sex; the period switch is left out for male. */
const notificationKeysFor = (sex: string | undefined) =>
  NOTIFICATION_KEYS.filter((k) => k !== 'period' || cycleFeaturesEnabled({ sex }))

const label = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

function Field({ children, why }: { children: React.ReactNode; why: string }) {
  return (
    <div>
      {children}
      <Why>{why}</Why>
    </div>
  )
}

function OptionCards({ name, options, value, onPick }: { name: string; options: string[]; value: string; onPick: (v: string) => void }) {
  return (
    <div role="radiogroup" aria-label={name} className="grid grid-cols-2 gap-2">
      {options.map((o) => (
        <button
          key={o}
          type="button"
          role="radio"
          aria-checked={value === o}
          onClick={() => onPick(o)}
          className={cn(
            'rounded-2xl border px-3 py-3 text-center font-label-lg text-label-lg transition-colors',
            value === o ? 'border-primary-container bg-primary-fixed text-on-primary-fixed' : 'border-hairline bg-surface-container-lowest text-on-surface-variant',
          )}
        >
          {label(o)}
        </button>
      ))}
    </div>
  )
}

const toggleIn = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])

const ACTIVITY_COPY: Record<ActivityLevel, { t: string; d: string; icon: string }> = {
  low: { t: 'Low', d: 'Mostly sitting', icon: 'weekend' },
  light: { t: 'Light', d: 'Some walking', icon: 'directions_walk' },
  moderate: { t: 'Moderate', d: 'Active most days', icon: 'self_improvement' },
  active: { t: 'Active', d: 'Training often', icon: 'directions_run' },
}

export function StepBody({ step, draft: d, errors: e, set, userName }: StepProps) {
  const today = todayISO()
  switch (step) {
    case 1:
      return (
        <ul className="flex flex-col gap-3">
          {[
            ...(cycleFeaturesEnabled({ sex: d.sex }) ? [['calendar_month', 'Understand your cycle with gentle estimates']] : []),
            ['water_drop', 'Build small habits like water, meals and sleep'],
            ['favorite', 'Keep everything in one calm, private place'],
          ].map(([icon, text]) => (
            <li key={text} className="flex items-center gap-3 rounded-2xl bg-surface-container-low px-4 py-3">
              <Icon name={icon} className="text-primary" />
              <span className="font-body-md text-body-md text-on-surface">{text}</span>
            </li>
          ))}
        </ul>
      )
    case 2:
      return (
        <div className="flex flex-col gap-4">
          <TextInput label="Your bunny’s name" value={d.bunnyName} maxLength={30} error={e.bunnyName} onChange={(ev) => set({ bunnyName: ev.target.value })} placeholder="Bloom" />
          <ul className="flex flex-col gap-2 rounded-2xl bg-surface-container-low p-4 font-body-md text-body-md text-on-surface-variant">
            <li>🔔 Sends you gentle reminders</li>
            <li>🧠 Remembers things for you</li>
            <li>🌷 Cheers you on, never nags</li>
          </ul>
        </div>
      )
    case 3:
      return (
        <div className="flex flex-col gap-4">
          <Field why="Used to show only the features that fit you. Optional.">
            <SexChips
              value={d.sex}
              onChange={(sex) => set({ sex, conditions: conditionsForSex(d.conditions, sex), goals: goalsForSex(d.goals, sex) })}
            />
          </Field>
          <div role="group" aria-label="Wellness goals" className="flex flex-wrap gap-2">
            {goalChoices(d.sex).map((g) => (
              <Chip key={g} accent="rose" selected={d.goals.includes(g)} className="!h-10 !px-4" onClick={() => set({ goals: toggleIn(d.goals, g) })}>
                {g}
              </Chip>
            ))}
          </div>
          {e.goals && <p role="alert" className="mt-2 font-body-sm text-body-sm text-error">{e.goals}</p>}
        </div>
      )
    case 4:
      return (
        <div className="flex flex-col gap-4">
          <div className="rounded-2xl bg-surface-container-low px-4 py-3">
            <span className="block font-label-md text-label-md text-on-surface-variant">Your name</span>
            <span className="font-title-md text-title-md text-on-surface">{userName}</span>
          </div>
          <Field why="Age helps tailor suggestions. Optional.">
            <TextInput label="Age" inputMode="numeric" value={d.age} error={e.age} onChange={(ev) => set({ age: ev.target.value })} placeholder="e.g. 28" />
          </Field>
          <Field why="Used for estimates like calories and water. Optional.">
            <TextInput label="Height (cm)" inputMode="decimal" value={d.heightCm} error={e.heightCm} onChange={(ev) => set({ heightCm: ev.target.value })} placeholder="e.g. 165" />
          </Field>
          <Field why="Used only for estimates, never judged. Optional.">
            <TextInput label="Weight (kg)" inputMode="decimal" value={d.weightKg} error={e.weightKg} onChange={(ev) => set({ weightKg: ev.target.value })} placeholder="e.g. 60" />
          </Field>
        </div>
      )
    case 5: {
      const off = !d.consent
      return (
        <div className="flex flex-col gap-4">
          <Toggle
            checked={d.consent}
            onChange={(v) => set({ consent: v })}
            label="I agree Bloomly can store my health information to personalise my experience. I can delete it anytime."
          />
          <fieldset disabled={off} className={cn('flex flex-col gap-4 border-0 p-0', off && 'opacity-50')}>
            <div>
              <legend className="mb-1.5 font-label-lg text-label-lg text-on-surface">Health conditions</legend>
              <div role="group" aria-label="Health conditions" className="flex flex-wrap gap-2">
                {conditionChoices(d.sex).map((c) => (
                  <Chip
                    key={c}
                    accent="lavender"
                    selected={d.conditions.includes(c)}
                    disabled={off}
                    onClick={() => set({ conditions: c === 'None' ? (d.conditions.includes('None') ? [] : ['None']) : toggleIn(d.conditions.filter((x) => x !== 'None'), c) })}
                  >
                    {c}
                  </Chip>
                ))}
              </div>
              {d.conditions.includes('Other') && (
                <TextInput className="mt-3" label="Other (optional)" value={d.otherCondition} maxLength={60} disabled={off} error={e.otherCondition} onChange={(ev) => set({ otherCondition: ev.target.value })} />
              )}
            </div>
            <TagInput label="Allergies" tags={d.allergies} disabled={off} onChange={(allergies) => set({ allergies })} placeholder="Type and press Enter" />
            <div>
              <TagInput label="Current medicines (names only)" tags={d.medicines} disabled={off} onChange={(medicines) => set({ medicines })} placeholder="Type and press Enter" />
              <Why>Bloomly never suggests doses. Always follow your doctor’s advice.</Why>
            </div>
          </fieldset>
          {off && <Why>With this off, nothing sensitive is saved. You can skip this step.</Why>}
        </div>
      )
    }
    case 6:
      return (
        <div className="flex flex-col gap-4">
          <p className="rounded-2xl bg-surface-container-low p-3 font-body-sm text-body-sm text-on-surface-variant">
            Predictions are estimates based on what you tell me. They are not medical advice.
          </p>
          <Toggle checked={d.cycleUnsure} onChange={(v) => set({ cycleUnsure: v })} label="I’m not sure" hint="Skip this for now. You can add it later." />
          <fieldset disabled={d.cycleUnsure} className={cn('flex flex-col gap-4 border-0 p-0', d.cycleUnsure && 'opacity-50')}>
            <TextInput label="Last period started" type="date" max={today} value={d.lastPeriodStart} error={e.lastPeriodStart} onChange={(ev) => set({ lastPeriodStart: ev.target.value })} />
            <TextInput label="Last period ended (optional)" type="date" max={today} min={d.lastPeriodStart || undefined} value={d.lastPeriodEnd} error={e.lastPeriodEnd} onChange={(ev) => set({ lastPeriodEnd: ev.target.value })} />
            <Stepper label="Average cycle length" unit="days" min={15} max={60} value={d.cycleLength} onChange={(cycleLength) => set({ cycleLength })} error={e.cycleLength} />
            <Stepper label="Period length" unit="days" min={1} max={15} value={d.periodLength} onChange={(periodLength) => set({ periodLength })} error={e.periodLength} />
          </fieldset>
          <Toggle checked={d.irregularCycles} onChange={(v) => set({ irregularCycles: v })} label="My cycles are irregular" hint="Estimates will be rougher." />
        </div>
      )
    case 7:
      return (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3">
            <TextInput label="Wake-up time" type="time" value={d.wakeTime} error={e.wakeTime} onChange={(ev) => set({ wakeTime: ev.target.value })} />
            <TextInput label="Bedtime" type="time" value={d.bedTime} error={e.bedTime} onChange={(ev) => set({ bedTime: ev.target.value })} />
          </div>
          <div>
            <span className="mb-1.5 block font-label-lg text-label-lg text-on-surface">Activity level</span>
            <div role="radiogroup" aria-label="Activity level" className="grid grid-cols-2 gap-2">
              {ACTIVITY_LEVELS.map((l) => (
                <button
                  key={l}
                  type="button"
                  role="radio"
                  aria-checked={d.activityLevel === l}
                  onClick={() => set({ activityLevel: l })}
                  className={cn(
                    'flex flex-col items-center gap-1 rounded-2xl border px-3 py-3 transition-colors',
                    d.activityLevel === l ? 'border-primary-container bg-primary-fixed' : 'border-hairline bg-surface-container-lowest',
                  )}
                >
                  <Icon name={ACTIVITY_COPY[l].icon} className="text-primary" />
                  <span className="font-label-lg text-label-lg text-on-surface">{ACTIVITY_COPY[l].t}</span>
                  <span className="font-body-sm text-body-sm text-on-surface-variant">{ACTIVITY_COPY[l].d}</span>
                </button>
              ))}
            </div>
          </div>
          <div>
            <label htmlFor="water-goal" className="mb-1.5 flex items-baseline justify-between font-label-lg text-label-lg text-on-surface">
              Daily water goal <span className="font-title-md text-title-md text-primary">{d.waterGoalMl.toLocaleString()} ml</span>
            </label>
            <input id="water-goal" type="range" min={500} max={6000} step={100} value={d.waterGoalMl} onChange={(ev) => set({ waterGoalMl: Number(ev.target.value) })} className="w-full accent-primary" />
            <Why>2,200 ml is a common starting point. Needs vary, so adjust it to what suits you.</Why>
            {e.waterGoalMl && <p role="alert" className="mt-1 font-body-sm text-body-sm text-error">{e.waterGoalMl}</p>}
          </div>
        </div>
      )
    case 8: {
      const n = d.notifications
      const upd = (patch: Partial<typeof n>) => set({ notifications: { ...n, ...patch } })
      return (
        <div className="flex flex-col gap-3">
          <p className="font-body-sm text-body-sm text-on-surface-variant">
            Your choices are saved with your profile. You can turn on reminders later from Reminders in the account menu. Bloomly won’t ask your browser for permission now.
          </p>
          {notificationKeysFor(d.sex).map((k) => (
            <Toggle key={k} checked={n[k]} onChange={(v) => upd({ [k]: v })} label={NOTIFICATION_LABELS[k]} />
          ))}
          <div className="grid grid-cols-2 gap-3">
            <TextInput label="Quiet hours start" type="time" value={n.quietStart ?? ''} onChange={(ev) => upd({ quietStart: ev.target.value || undefined })} />
            <TextInput label="Quiet hours end" type="time" value={n.quietEnd ?? ''} onChange={(ev) => upd({ quietEnd: ev.target.value || undefined })} />
          </div>
          {e.notifications && <p role="alert" className="font-body-sm text-body-sm text-error">{e.notifications}</p>}
          <Toggle checked={n.hidePreviews} onChange={(v) => upd({ hidePreviews: v })} label="Hide sensitive previews" hint="Notifications won’t show health details on your lock screen." />
        </div>
      )
    }
    case 9:
      return (
        <div className="flex flex-col gap-4">
          <BunnyPreview outfit={d.bunnyOutfit} accessory={d.bunnyAccessory} background={d.bunnyBackground} />
          <div>
            <span className="mb-1.5 block font-label-lg text-label-lg text-on-surface">Outfit</span>
            <OptionCards name="Outfit" options={OUTFITS} value={d.bunnyOutfit} onPick={(bunnyOutfit) => set({ bunnyOutfit })} />
          </div>
          <div>
            <span className="mb-1.5 block font-label-lg text-label-lg text-on-surface">Accessory</span>
            <OptionCards name="Accessory" options={ACCESSORIES} value={d.bunnyAccessory} onPick={(bunnyAccessory) => set({ bunnyAccessory })} />
          </div>
          <div>
            <span className="mb-1.5 block font-label-lg text-label-lg text-on-surface">Background</span>
            <OptionCards name="Background" options={BACKGROUNDS} value={d.bunnyBackground} onPick={(bunnyBackground) => set({ bunnyBackground })} />
          </div>
        </div>
      )
    default:
      return <Summary d={d} />
  }
}

function Summary({ d }: { d: Draft }) {
  const keys = notificationKeysFor(d.sex)
  const on = keys.filter((k) => d.notifications[k]).length
  const rows: [string, string][] = [
    ['Bunny', `${d.bunnyName.trim() || 'Bloom'}${d.bunnyOutfit !== 'none' ? `, ${d.bunnyOutfit}` : ''}`],
    ['Goals', d.goals.join(', ') || 'None yet'],
    ['About you', [d.age && `${d.age} yrs`, d.heightCm && `${d.heightCm} cm`, d.weightKg && `${d.weightKg} kg`].filter(Boolean).join(' · ') || 'Not added'],
    ['Health info', d.consent ? 'Saved with your consent' : 'Not stored'],
    ...(cycleFeaturesEnabled({ sex: d.sex })
      ? [['Cycle', d.cycleUnsure || !d.lastPeriodStart ? 'Not added yet' : `Last period ${d.lastPeriodStart}, ~${d.cycleLength}-day cycle (estimate)`] as [string, string]]
      : []),
    ['Routine', `Wake ${d.wakeTime || '-'}, bed ${d.bedTime || '-'}, water ${d.waterGoalMl.toLocaleString()} ml`],
    ['Reminders', `${on} of ${keys.length} on${d.notifications.hidePreviews ? ', previews hidden' : ''}`],
  ]
  return (
    <div className="flex flex-col gap-4">
      <BunnyPreview outfit={d.bunnyOutfit} accessory={d.bunnyAccessory} background={d.bunnyBackground} className="!h-40 !w-40" />
      <dl className="divide-y divide-hairline rounded-2xl bg-surface-container-low px-4">
        {rows.map(([k, v]) => (
          <div key={k} className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:justify-between sm:gap-4">
            <dt className="font-label-md text-label-md text-on-surface-variant">{k}</dt>
            <dd className="font-body-md text-body-md text-on-surface sm:text-right">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
