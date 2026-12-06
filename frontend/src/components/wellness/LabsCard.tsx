import { useState, type FormEvent } from 'react'
import { ISO_DATE } from '../../lib/profile'
import type { RecordView } from '../../lib/records'
import { LAB_DISCLAIMER, LAB_TESTS, labTest, typicalRange, type LabData, type LabEntry, type LabGroup } from '../../lib/wellness'
import { Card } from '../ui/Card'
import { PillButton } from '../ui/PillButton'
import { EmptyState } from '../ui/States'
import { SectionHeader } from '../ui/SectionHeader'
import { TextInput } from '../ui/TextInput'
import { Chart } from './Chart'
import { ConfirmDelete, Disclaimer, SelectField, TextAreaField } from './Fields'
import { fmtDate } from './NotesCard'

interface Api {
  create: (date: string, data: LabData) => Promise<RecordView<LabData> | null>
  update: (id: string, date: string, data: LabData) => Promise<RecordView<LabData> | null>
  remove: (id: string) => Promise<boolean>
}

const num = (n: number) => (Math.round(n * 100) / 100).toString()

/** Manual lab entries with per-test history. Values are shown as entered; Bloomly never judges them. */
export function LabsCard({ groups, today, api }: { groups: LabGroup[]; today: string; api: Api }) {
  const [editing, setEditing] = useState<LabEntry | null>(null)
  const [test, setTest] = useState(LAB_TESTS[0].id)
  const [value, setValue] = useState('')
  const [unit, setUnit] = useState(LAB_TESTS[0].unit)
  const [date, setDate] = useState(today)
  const [labName, setLabName] = useState('')
  const [notes, setNotes] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  const reset = () => {
    setEditing(null)
    setTest(LAB_TESTS[0].id)
    setValue('')
    setUnit(LAB_TESTS[0].unit)
    setDate(today)
    setLabName('')
    setNotes('')
    setErrors({})
  }
  const pickTest = (id: string) => {
    // Follow the new test's usual unit unless the user typed a different one.
    if (unit === labTest(test)?.unit) setUnit(labTest(id)?.unit ?? unit)
    setTest(id)
  }
  const startEdit = (l: LabEntry) => {
    setEditing(l)
    setTest(l.test)
    setValue(String(l.value))
    setUnit(l.unit)
    setDate(l.date)
    setLabName(l.labName ?? '')
    setNotes(l.notes ?? '')
    setErrors({})
  }
  async function submit(e: FormEvent) {
    e.preventDefault()
    const errs: Record<string, string> = {}
    const n = Number(value)
    if (!value.trim() || !Number.isFinite(n)) errs.value = 'Enter the number from your report'
    else if (n < 0 || n > 1_000_000) errs.value = 'Value must be between 0 and 1,000,000'
    if (!unit.trim()) errs.unit = 'Add the unit from your report'
    else if (unit.length > 20) errs.unit = 'Unit can be at most 20 characters'
    if (!ISO_DATE.test(date)) errs.date = 'Pick the report date'
    if (labName.length > 120) errs.labName = 'At most 120 characters'
    if (notes.length > 1000) errs.notes = 'At most 1000 characters'
    setErrors(errs)
    if (Object.keys(errs).length) return
    const data: LabData = { test, value: n, unit: unit.trim() }
    if (labName.trim()) data.labName = labName.trim()
    if (notes.trim()) data.notes = notes.trim()
    setBusy(true)
    const saved = editing ? await api.update(editing.id, date, data) : await api.create(date, data)
    setBusy(false)
    if (saved) reset()
  }

  return (
    <Card className="!rounded-xl !p-space-lg" aria-label="Lab results">
      <SectionHeader icon="lab_profile" accent="plum" title="Lab results" />
      <Disclaimer className="mb-space-md">{LAB_DISCLAIMER} Type in the numbers from your own report.</Disclaimer>
      <form onSubmit={submit} noValidate aria-label={editing ? 'Edit lab result' : 'Add lab result'} className="mb-space-md flex flex-col gap-space-sm">
        <div className="grid grid-cols-1 gap-space-sm sm:grid-cols-2">
          <SelectField label="Test" value={test} onChange={pickTest}>
            {LAB_TESTS.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </SelectField>
          <TextInput label="Report date" type="date" value={date} error={errors.date} onChange={(e) => setDate(e.target.value)} />
          <TextInput label="Value" type="number" inputMode="decimal" step="any" value={value} error={errors.value} onChange={(e) => setValue(e.target.value)} />
          <TextInput label="Unit" value={unit} maxLength={30} error={errors.unit} onChange={(e) => setUnit(e.target.value)} />
        </div>
        <TextInput label="Lab name (optional)" value={labName} maxLength={140} error={errors.labName} onChange={(e) => setLabName(e.target.value)} />
        <TextAreaField label="Notes (optional)" value={notes} error={errors.notes} onChange={(e) => setNotes(e.target.value)} />
        <div className="flex gap-2">
          <PillButton type="submit" variant="primary" icon={editing ? 'check' : 'add'} disabled={busy}>
            {editing ? 'Save result' : 'Add result'}
          </PillButton>
          {editing && (
            <PillButton variant="ghost" onClick={reset}>
              Cancel
            </PillButton>
          )}
        </div>
      </form>
      {groups.length === 0 ? (
        <EmptyState bunny={false} title="No lab results yet" description="Add numbers from a lab report to see how each one changes over time." />
      ) : (
        <ul className="flex flex-col gap-space-sm">
          {groups.map((g) => {
            const range = typicalRange(g.test.id, g.latest.unit)
            return (
              <li key={g.test.id} aria-label={`${g.test.label} history`} className="rounded-2xl bg-surface-container-low p-3">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="font-title-md text-title-md text-on-surface">{g.test.label}</h3>
                  <span className="font-title-md text-title-md font-bold text-on-surface">
                    {num(g.latest.value)} {g.latest.unit}
                  </span>
                </div>
                <p className="font-label-sm text-label-sm text-secondary">
                  Latest on {fmtDate(g.latest.date)}
                  {g.change !== null && g.previous ? ` · ${g.change === 0 ? 'same as' : `${g.change > 0 ? 'up' : 'down'} ${num(Math.abs(g.change))} from`} the result on ${fmtDate(g.previous.date)}` : ''}
                </p>
                {range && <p className="mt-1 font-label-sm text-label-sm text-on-surface-variant">{range}</p>}
                {g.entries.length > 1 && (
                  <Chart className="mt-2" kind="line" title={`${g.test.label} results over time`} unit={g.latest.unit} points={g.entries.map((e) => ({ label: fmtDate(e.date), value: e.value }))} />
                )}
                <ul className="mt-2 flex flex-col gap-1">
                  {[...g.entries].reverse().map((e) => (
                    <li key={e.id} className="flex items-center justify-between gap-2 rounded-xl bg-surface-container-lowest px-2.5 py-1.5">
                      <span className="min-w-0 font-body-sm text-body-sm text-on-surface">
                        {fmtDate(e.date)}: {num(e.value)} {e.unit}
                        {e.labName ? ` · ${e.labName}` : ''}
                        {e.notes && <span className="block break-words text-on-surface-variant">{e.notes}</span>}
                      </span>
                      <span className="flex shrink-0 gap-1.5">
                        <PillButton variant="compactWhite" icon="edit" aria-label={`Edit ${g.test.label} result of ${fmtDate(e.date)}`} onClick={() => startEdit(e)}>
                          Edit
                        </PillButton>
                        <ConfirmDelete what={`${g.test.label} result of ${fmtDate(e.date)}`} onConfirm={() => void api.remove(e.id)} />
                      </span>
                    </li>
                  ))}
                </ul>
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}
