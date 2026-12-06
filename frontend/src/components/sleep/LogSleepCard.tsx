import { useState, type FormEvent } from 'react'
import { prepareSleep, sleepDuration, durationLabel, type SleepEntry, type SleepForm } from '../../lib/sleep'
import { Card } from '../ui/Card'
import { PillButton } from '../ui/PillButton'
import { SectionHeader } from '../ui/SectionHeader'
import { TextInput } from '../ui/TextInput'
import { ScaleField, TextAreaField } from '../wellness/Fields'
import { dayLabel } from './SleepHero'

const NOTES_MAX = 1000

function Fields({ entry, date, onSave }: { entry: SleepEntry | null; date: string; onSave: (form: SleepForm) => Promise<boolean> }) {
  const [bed, setBed] = useState(entry?.bedTime ?? '')
  const [wake, setWake] = useState(entry?.wakeTime ?? '')
  const [quality, setQuality] = useState<number | undefined>(entry?.quality)
  const [energy, setEnergy] = useState<number | undefined>(entry?.morningEnergy)
  const [awake, setAwake] = useState<number | undefined>(entry?.awakenings)
  const [notes, setNotes] = useState(entry?.notes ?? '')
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const dur = sleepDuration(bed, wake)
  const same = !!bed && bed === wake
  const touch = () => setStatus(null)
  const step = (d: number) => {
    touch()
    setAwake((v) => Math.min(20, Math.max(0, (v ?? 0) + d)))
  }
  async function submit(e: FormEvent) {
    e.preventDefault()
    const prepared = prepareSleep({ bedTime: bed, wakeTime: wake, quality, morningEnergy: energy, awakenings: awake === undefined ? '' : String(awake), notes })
    if ('error' in prepared) {
      setError(prepared.error)
      return
    }
    setError(null)
    setBusy(true)
    const ok = await onSave({ bedTime: bed, wakeTime: wake, quality, morningEnergy: energy, awakenings: awake === undefined ? '' : String(awake), notes })
    setBusy(false)
    setStatus(ok ? (entry ? `Updated the night of ${dayLabel(date)}.` : `Saved the night of ${dayLabel(date)}.`) : null)
  }
  return (
    <form onSubmit={submit} noValidate aria-label="Log sleep" className="flex flex-col gap-space-md">
      <div className="grid grid-cols-1 gap-space-md min-[400px]:grid-cols-2">
        <TextInput label="Bedtime" type="time" value={bed} onChange={(e) => { touch(); setBed(e.target.value) }} />
        <TextInput label="Wake time" type="time" value={wake} onChange={(e) => { touch(); setWake(e.target.value) }} />
      </div>
      <p aria-live="polite" className="font-body-md text-body-md text-on-surface-variant">
        {dur !== null ? (
          <>
            Time asleep: <strong className="text-on-surface">{durationLabel(dur)}</strong>
          </>
        ) : same ? (
          <span className="text-error">Bedtime and wake time cannot be the same</span>
        ) : (
          'Pick both times to see how long you slept.'
        )}
      </p>
      <ScaleField label="Sleep quality" hint="1 restless, 5 restful" min={1} max={5} value={quality} onChange={(v) => { touch(); setQuality(v) }} />
      <ScaleField label="Morning energy" hint="1 drained, 5 energised" min={1} max={5} value={energy} onChange={(v) => { touch(); setEnergy(v) }} />
      <div className="flex items-center justify-between gap-3">
        <span id="awakenings-label" className="font-label-lg text-label-lg text-on-surface">
          Times you woke up
        </span>
        <div role="group" aria-labelledby="awakenings-label" className="flex items-center gap-2">
          <button type="button" aria-label="Fewer awakenings" disabled={!awake} onClick={() => step(-1)} className="h-10 w-10 rounded-full border border-hairline bg-surface-container-lowest text-on-surface focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50">
            −
          </button>
          <output aria-label="Awakenings" className="w-8 text-center font-label-lg text-label-lg text-on-surface">
            {awake ?? '–'}
          </output>
          <button type="button" aria-label="More awakenings" disabled={awake === 20} onClick={() => step(1)} className="h-10 w-10 rounded-full border border-hairline bg-surface-container-lowest text-on-surface focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50">
            +
          </button>
        </div>
      </div>
      <div>
        <TextAreaField label="Notes (optional)" value={notes} maxLength={NOTES_MAX} onChange={(e) => { touch(); setNotes(e.target.value) }} />
        <p className="mt-1 text-right font-label-sm text-label-sm text-on-surface-variant">
          {notes.length} / {NOTES_MAX}
        </p>
      </div>
      {error && (
        <p role="alert" className="font-body-sm text-body-sm text-error">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <PillButton type="submit" variant="primary" icon="bedtime" disabled={busy}>
          {entry ? 'Update night' : 'Save night'}
        </PillButton>
        {status && (
          <p role="status" className="font-body-md text-body-md text-tertiary">
            {status}
          </p>
        )}
      </div>
    </form>
  )
}

interface Props {
  today: string
  date: string
  onDate: (d: string) => void
  entry: SleepEntry | null
  loading: boolean
  nonce: number
  onSave: (date: string, form: SleepForm) => Promise<boolean>
}

/** "Log last night": the wake date picks the night; changing it loads that night for editing. */
export function LogSleepCard({ today, date, onDate, entry, loading, nonce, onSave }: Props) {
  return (
    <Card id="log-sleep" className="!rounded-xl !p-space-lg">
      <SectionHeader icon="bedtime" accent="lavender" title="Log last night" />
      <div className="flex flex-col gap-space-md">
        <TextInput label="Morning you woke up" type="date" max={today} value={date} onChange={(e) => e.target.value && e.target.value <= today && onDate(e.target.value)} />
        <Fields key={`${date}|${loading}|${nonce}`} entry={entry} date={date} onSave={(f) => onSave(date, f)} />
      </div>
    </Card>
  )
}
