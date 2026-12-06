import { useState } from 'react'
import { PillButton, TextInput } from '../ui'
import { SelectField, TextAreaField } from '../wellness/Fields'
import { ACTIVITY_CATEGORIES, CATEGORY_NAME, INTENSITIES, prepareActivity, type ActivityCategory, type ActivityEntry, type Intensity, type WorkoutForm } from '../../lib/fitness'

export const emptyForm = (): WorkoutForm => ({ category: 'walking', name: '', durationMin: '', intensity: undefined, distanceKm: '', notes: '' })
export const formOf = (a: ActivityEntry): WorkoutForm => ({
  category: a.category,
  name: a.name,
  durationMin: String(a.durationMin),
  intensity: a.intensity,
  distanceKm: a.distanceKm === undefined ? '' : String(a.distanceKm),
  notes: a.notes ?? '',
  time: a.time,
  routineId: a.routineId,
})

/** Add / edit form. Validates with prepareActivity first, so an invalid form sends nothing. */
export function WorkoutFormFields({ initial, submitLabel, onSubmit, onCancel }: { initial: WorkoutForm; submitLabel: string; onSubmit: (f: WorkoutForm) => Promise<boolean>; onCancel?: () => void }) {
  const [f, setF] = useState<WorkoutForm>(initial)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (p: Partial<WorkoutForm>) => setF((x) => ({ ...x, ...p }))
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const p = prepareActivity(f)
    if ('error' in p) return setErr(p.error)
    setErr(null)
    setBusy(true)
    const ok = await onSubmit(f)
    setBusy(false)
    if (ok && !onCancel) setF(emptyForm())
  }
  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-3">
      <SelectField label="Category" value={f.category} onChange={(v) => set({ category: v as ActivityCategory })}>
        {ACTIVITY_CATEGORIES.map((c) => (
          <option key={c} value={c}>
            {CATEGORY_NAME[c]}
          </option>
        ))}
      </SelectField>
      <TextInput label="Name" value={f.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} />
      <div className="grid grid-cols-1 gap-3 min-[400px]:grid-cols-2">
        <TextInput label="Minutes" inputMode="numeric" value={f.durationMin} onChange={(e) => set({ durationMin: e.target.value })} />
        <SelectField label="Intensity" value={f.intensity ?? ''} onChange={(v) => set({ intensity: (v || undefined) as Intensity | undefined })}>
          <option value="">Not set</option>
          {INTENSITIES.map((i) => (
            <option key={i} value={i}>
              {i[0].toUpperCase() + i.slice(1)}
            </option>
          ))}
        </SelectField>
      </div>
      {f.category === 'walking' && <TextInput label="Distance in km (optional)" inputMode="decimal" value={f.distanceKm} onChange={(e) => set({ distanceKm: e.target.value })} />}
      <TextAreaField label="Notes (optional)" value={f.notes} maxLength={1000} onChange={(e) => set({ notes: e.target.value })} />
      {err && (
        <p role="alert" className="font-body-sm text-body-sm text-error">
          {err}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <PillButton type="submit" disabled={busy}>
          {submitLabel}
        </PillButton>
        {onCancel && (
          <PillButton variant="ghost" onClick={onCancel}>
            Cancel
          </PillButton>
        )}
      </div>
    </form>
  )
}
