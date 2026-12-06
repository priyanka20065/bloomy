import { useState, type FormEvent } from 'react'
import { HHMM, ISO_DATE } from '../../lib/profile'
import type { RecordView } from '../../lib/records'
import type { AppointmentData, AppointmentEntry, Hub } from '../../lib/wellness'
import { Card } from '../ui/Card'
import { Icon } from '../ui/Icon'
import { PillButton } from '../ui/PillButton'
import { EmptyState } from '../ui/States'
import { SectionHeader } from '../ui/SectionHeader'
import { TextInput } from '../ui/TextInput'
import { ConfirmDelete } from './Fields'
import { fmtDate } from './NotesCard'

interface Api {
  create: (date: string, data: AppointmentData) => Promise<RecordView<AppointmentData> | null>
  update: (id: string, date: string, data: AppointmentData) => Promise<RecordView<AppointmentData> | null>
  remove: (id: string) => Promise<boolean>
}

const dataOf = ({ id: _id, date: _date, ...rest }: AppointmentEntry): AppointmentData => rest

/** Doctor appointments: upcoming and past, add, edit, delete and mark done. The shape is general so other modules can reuse it. */
export function AppointmentsCard({ hub, upcoming, past, today, api }: { hub: Hub; upcoming: AppointmentEntry[]; past: AppointmentEntry[]; today: string; api: Api }) {
  const [editing, setEditing] = useState<AppointmentEntry | null>(null)
  const [date, setDate] = useState(today)
  const [time, setTime] = useState('')
  const [doctor, setDoctor] = useState('')
  const [place, setPlace] = useState('')
  const [reason, setReason] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  const reset = () => {
    setEditing(null)
    setDate(today)
    setTime('')
    setDoctor('')
    setPlace('')
    setReason('')
    setErrors({})
  }
  const startEdit = (a: AppointmentEntry) => {
    setEditing(a)
    setDate(a.date)
    setTime(a.time ?? '')
    setDoctor(a.doctor)
    setPlace(a.place ?? '')
    setReason(a.reason ?? '')
    setErrors({})
  }
  async function submit(e: FormEvent) {
    e.preventDefault()
    const errs: Record<string, string> = {}
    if (!ISO_DATE.test(date)) errs.date = 'Pick a date'
    if (time && !HHMM.test(time)) errs.time = 'Use a time like 09:30'
    if (!doctor.trim()) errs.doctor = 'Add who you are seeing'
    else if (doctor.trim().length > 120) errs.doctor = 'At most 120 characters'
    if (place.length > 200) errs.place = 'At most 200 characters'
    if (reason.length > 500) errs.reason = 'At most 500 characters'
    setErrors(errs)
    if (Object.keys(errs).length) return
    const data: AppointmentData = { ...(editing ? dataOf(editing) : { hub }), doctor: doctor.trim() }
    for (const [k, v] of [['time', time], ['place', place.trim()], ['reason', reason.trim()]] as const) {
      if (v) data[k] = v
      else delete data[k]
    }
    setBusy(true)
    const saved = editing ? await api.update(editing.id, date, data) : await api.create(date, data)
    setBusy(false)
    if (saved) reset()
  }
  const setDone = (a: AppointmentEntry, done: boolean) => void api.update(a.id, a.date, { ...dataOf(a), done })

  const row = (a: AppointmentEntry) => (
    <li key={a.id} className="rounded-2xl bg-surface-container-low p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 className="break-words font-title-md text-title-md text-on-surface">
            {a.doctor}
            {a.done && <span className="ml-2 rounded-full bg-tertiary-container/50 px-2 py-0.5 font-label-sm text-label-sm text-on-tertiary-container">Done</span>}
          </h4>
          <span className="block font-label-sm text-label-sm text-secondary">
            {fmtDate(a.date)}
            {a.time ? ` at ${a.time}` : ''}
            {a.place ? ` · ${a.place}` : ''}
          </span>
          {a.reason && <p className="mt-1 break-words font-body-md text-body-md text-on-surface-variant">{a.reason}</p>}
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
          <PillButton variant="compact" icon={a.done ? 'undo' : 'check_circle'} aria-label={`${a.done ? 'Mark not done' : 'Mark done'}: ${a.doctor}`} onClick={() => setDone(a, !a.done)}>
            {a.done ? 'Undo' : 'Mark done'}
          </PillButton>
          <PillButton variant="compactWhite" icon="edit" aria-label={`Edit appointment ${a.doctor}`} onClick={() => startEdit(a)}>
            Edit
          </PillButton>
          <ConfirmDelete what={`appointment ${a.doctor}`} onConfirm={() => void api.remove(a.id)} />
        </div>
      </div>
    </li>
  )

  return (
    <Card className="!rounded-xl !p-space-lg" aria-label="Doctor appointments">
      <SectionHeader icon="event_available" accent="mist" title="Doctor appointments" />
      <form onSubmit={submit} noValidate aria-label={editing ? 'Edit appointment' : 'Add appointment'} className="mb-space-md flex flex-col gap-space-sm">
        <div className="grid grid-cols-1 gap-space-sm sm:grid-cols-2">
          <TextInput label="Appointment date" type="date" value={date} error={errors.date} onChange={(e) => setDate(e.target.value)} />
          <TextInput label="Time (optional)" type="time" value={time} error={errors.time} onChange={(e) => setTime(e.target.value)} />
        </div>
        <TextInput label="Doctor" value={doctor} maxLength={140} error={errors.doctor} onChange={(e) => setDoctor(e.target.value)} />
        <TextInput label="Place (optional)" value={place} maxLength={220} error={errors.place} onChange={(e) => setPlace(e.target.value)} />
        <TextInput label="Reason (optional)" value={reason} maxLength={520} error={errors.reason} onChange={(e) => setReason(e.target.value)} />
        <div className="flex gap-2">
          <PillButton type="submit" variant="primary" icon={editing ? 'check' : 'add'} disabled={busy}>
            {editing ? 'Save appointment' : 'Add appointment'}
          </PillButton>
          {editing && (
            <PillButton variant="ghost" onClick={reset}>
              Cancel
            </PillButton>
          )}
        </div>
      </form>
      <h3 className="mb-2 flex items-center gap-1.5 font-title-md text-title-md text-on-surface">
        <Icon name="upcoming" className="text-[18px] text-primary" />
        Upcoming
      </h3>
      {upcoming.length === 0 ? <EmptyState bunny={false} title="Nothing booked" description="Add your next visit so you remember to prepare questions." /> : <ul className="flex flex-col gap-2">{upcoming.map(row)}</ul>}
      {past.length > 0 && (
        <>
          <h3 className="mb-2 mt-space-md font-title-md text-title-md text-on-surface">Past</h3>
          <ul className="flex flex-col gap-2">{past.map(row)}</ul>
        </>
      )}
    </Card>
  )
}
