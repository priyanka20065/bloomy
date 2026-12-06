import { useId, useState } from 'react'
import { cn } from '../../lib/cn'
import { parseISO } from '../../lib/dates'
import { FLOWS, FLOW_LABEL, KIND_LABEL, SYMPTOM_OPTIONS, type CycleLogData, type CycleLogEntry, type DayKind, type Flow } from '../../lib/period'
import { Chip } from '../ui/Chip'
import { Icon } from '../ui/Icon'
import { PillButton } from '../ui/PillButton'

const FLOW_DOTS: Record<Flow, number> = { none: 0, spotting: 1, light: 1, medium: 2, heavy: 3 }

interface Props {
  date: string
  today: string
  entry?: CycleLogEntry
  kinds: DayKind[]
  busy: boolean
  onSave: (data: CycleLogData) => Promise<boolean>
  onPeriodStart: () => void
  onPeriodEnd: () => void
}

/**
 * Log for one day. Remount with `key={date}` to reset the draft when another day is picked.
 * Future days only show what is estimated for them; nothing can be logged yet.
 */
export function DayLog({ date, today, entry, kinds, busy, onSave, onPeriodStart, onPeriodEnd }: Props) {
  const id = useId()
  const [flow, setFlow] = useState<Flow>(entry?.flow ?? 'none')
  const [symptoms, setSymptoms] = useState<string[]>(entry?.symptoms ?? [])
  const [other, setOther] = useState(entry?.other ?? '')
  const [notes, setNotes] = useState(entry?.notes ?? '')
  const [saved, setSaved] = useState(false)
  const future = date > today
  const heading = parseISO(date).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
  const touch = () => setSaved(false)

  const toggle = (sid: string) => {
    touch()
    setSymptoms((l) => (l.includes(sid) ? l.filter((x) => x !== sid) : [...l, sid]))
  }

  return (
    <section aria-label={`Log for ${heading}`} className="flex flex-col gap-space-md">
      <div>
        <h3 className="font-title-md text-title-md text-on-surface">{heading}</h3>
        {kinds.length > 0 && (
          <p className="mt-0.5 font-body-sm text-body-sm text-on-surface-variant">{kinds.map((k) => KIND_LABEL[k]).join(' · ')}</p>
        )}
      </div>

      {future ? (
        <p className="rounded-2xl bg-surface-container-low p-3 font-body-md text-body-md text-on-surface-variant">
          This day has not happened yet. Any dates shown for it are estimates, not guarantees. You can log it on the day.
        </p>
      ) : (
        <form
          className="flex flex-col gap-space-md"
          onSubmit={async (e) => {
            e.preventDefault()
            const ok = await onSave({ flow, symptoms, other, notes })
            setSaved(ok)
          }}
        >
          <div className="flex flex-wrap gap-2">
            <PillButton variant="compact" icon="water_drop" disabled={busy} onClick={onPeriodStart}>
              Period started
            </PillButton>
            <PillButton variant="compactPlum" icon="check_circle" disabled={busy} onClick={onPeriodEnd}>
              Period ended
            </PillButton>
          </div>

          <div role="radiogroup" aria-labelledby={`${id}-flow`} className="flex flex-col gap-1.5">
            <span id={`${id}-flow`} className="font-label-lg text-label-lg text-on-surface">
              Flow
            </span>
            <div className="grid grid-cols-5 gap-1.5">
              {FLOWS.map((f) => (
                <button
                  key={f}
                  type="button"
                  role="radio"
                  aria-checked={flow === f}
                  onClick={() => {
                    touch()
                    setFlow(f)
                  }}
                  className={cn(
                    'flex h-14 flex-col items-center justify-center gap-0.5 rounded-2xl font-label-sm text-label-sm transition-colors motion-reduce:transition-none',
                    flow === f ? 'bg-primary-container font-bold text-on-primary-container shadow-glow-sm' : 'border border-hairline bg-surface-container-lowest text-on-surface-variant',
                  )}
                >
                  <span aria-hidden="true" className="flex h-3 items-center gap-0.5">
                    {FLOW_DOTS[f] === 0 ? <span className="h-1 w-3 rounded-full bg-current opacity-40" /> : Array.from({ length: FLOW_DOTS[f] }, (_, i) => <Icon key={i} name="water_drop" filled className="text-[12px]" />)}
                  </span>
                  {FLOW_LABEL[f]}
                </button>
              ))}
            </div>
          </div>

          <div role="group" aria-labelledby={`${id}-sym`} className="flex flex-col gap-1.5">
            <span id={`${id}-sym`} className="font-label-lg text-label-lg text-on-surface">
              Symptoms
            </span>
            <div className="flex flex-wrap gap-2">
              {SYMPTOM_OPTIONS.map((s) => (
                <Chip key={s.id} icon={s.icon} accent="rose" selected={symptoms.includes(s.id)} onClick={() => toggle(s.id)} className="h-10">
                  {s.label}
                </Chip>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor={`${id}-other`} className="mb-1.5 block font-label-lg text-label-lg text-on-surface">
              Other symptoms
            </label>
            <input
              id={`${id}-other`}
              value={other}
              maxLength={500}
              onChange={(e) => {
                touch()
                setOther(e.target.value)
              }}
              placeholder="Anything else you noticed"
              className="h-12 w-full rounded-2xl border border-hairline bg-surface-container-lowest px-4 font-body-md text-body-md text-on-surface placeholder:text-secondary/60 focus:border-primary-container focus:shadow-ring focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor={`${id}-notes`} className="mb-1.5 block font-label-lg text-label-lg text-on-surface">
              Notes
            </label>
            <textarea
              id={`${id}-notes`}
              value={notes}
              maxLength={2000}
              rows={3}
              onChange={(e) => {
                touch()
                setNotes(e.target.value)
              }}
              placeholder="A few words for future you"
              className="w-full resize-y rounded-2xl border border-hairline bg-surface-container-lowest px-4 py-3 font-body-md text-body-md text-on-surface placeholder:text-secondary/60 focus:border-primary-container focus:shadow-ring focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-3">
            <PillButton type="submit" variant="primary" icon="save" disabled={busy} className="!py-3">
              {entry ? 'Update log' : 'Save log'}
            </PillButton>
            <span role="status" className="font-label-md text-label-md text-tertiary">
              {saved ? 'Saved' : ''}
            </span>
          </div>
        </form>
      )}
    </section>
  )
}
