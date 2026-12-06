import { useState } from 'react'
import { APPT_KINDS, countdownLabel, type Appointment } from '../../lib/appointments'
import { friendlyDate, parseISO, todayISO } from '../../lib/dates'
import { Card } from '../ui/Card'
import { Icon } from '../ui/Icon'
import { PillButton } from '../ui/PillButton'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const kindOf = (a: Appointment) => APPT_KINDS.find((k) => k.id === a.kind) ?? { id: 'other', label: 'Appointment', icon: 'event' }
const timeLine = (a: Appointment) => (a.time ? `${a.time}${a.durationMin ? ` · ${a.durationMin} min` : ''}` : a.durationMin ? `${a.durationMin} min` : '')

export interface ApptActions {
  onEdit: (a: Appointment) => void
  onToggle: (a: Appointment) => void
  onDelete: (a: Appointment) => void
  onCalendar: (a: Appointment) => void
}

/** Highlighted card for the next appointment. */
export function NextUpCard({ appt, now, actions }: { appt: Appointment; now: Date; actions: ApptActions }) {
  const k = kindOf(appt)
  const today = todayISO()
  const qs = appt.questions ?? []
  return (
    <Card variant="tinted" aria-label="Next up">
      <p className="font-label-sm text-label-sm uppercase tracking-widest text-secondary">Next up</p>
      <p className="mt-1 font-display-lg-mobile text-display-lg-mobile text-on-surface">{countdownLabel(appt, now)}</p>
      <p className="mt-2 flex items-center gap-1.5 font-title-md text-title-md text-on-surface">
        <Icon name={k.icon} className="text-[20px] text-primary" />
        <span className="min-w-0 break-words">
          {k.label} · With {appt.doctor}
        </span>
      </p>
      <p className="mt-1 font-body-md text-body-md text-on-surface-variant">
        {friendlyDate(appt.date, today)}
        {timeLine(appt) && ` · ${timeLine(appt)}`}
      </p>
      {appt.place && (
        <p className="mt-1 flex items-start gap-1.5 break-words font-body-md text-body-md text-on-surface-variant">
          <Icon name="location_on" className="text-[18px]" />
          {appt.place}
        </p>
      )}
      {appt.phone && (
        <a href={`tel:${appt.phone.replace(/[^+\d]/g, '')}`} className="mt-1 inline-flex min-h-[44px] items-center gap-1.5 font-label-lg text-label-lg text-primary underline">
          <Icon name="call" className="text-[18px]" />
          Call {appt.phone}
        </a>
      )}
      {appt.reason && <p className="mt-2 break-words font-body-md text-body-md text-on-surface">{appt.reason}</p>}
      {qs.length > 0 && (
        <div className="mt-3">
          <h3 className="font-label-lg text-label-lg text-on-surface">Questions to ask</h3>
          <ul className="mt-1 list-disc pl-5 font-body-md text-body-md text-on-surface-variant">
            {qs.slice(0, 3).map((q, i) => (
              <li key={i} className="break-words">
                {q}
              </li>
            ))}
          </ul>
          {qs.length > 3 && <p className="mt-1 font-label-md text-label-md text-secondary">+{qs.length - 3} more</p>}
        </div>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <PillButton variant="compact" icon="event" onClick={() => actions.onCalendar(appt)}>
          Add to calendar
        </PillButton>
        <PillButton variant="compactWhite" icon="edit" aria-label={`Edit appointment with ${appt.doctor} on ${friendlyDate(appt.date, today)}`} onClick={() => actions.onEdit(appt)}>
          Edit
        </PillButton>
        <PillButton variant="compactWhite" icon="check_circle" aria-label={`Mark done: ${appt.doctor}`} onClick={() => actions.onToggle(appt)}>
          Mark done
        </PillButton>
      </div>
    </Card>
  )
}

/** One row in the Upcoming or Past list. */
export function AppointmentItem({ appt, now, actions }: { appt: Appointment; now: Date; actions: ApptActions }) {
  const [asking, setAsking] = useState(false)
  const k = kindOf(appt)
  const d = parseISO(appt.date)
  const nice = friendlyDate(appt.date, todayISO())
  const meta = [timeLine(appt), appt.place].filter(Boolean).join(' · ')
  return (
    <li className="rounded-2xl bg-surface-container-low p-3">
      <div className="flex items-start gap-3">
        <div className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-2xl bg-blush text-on-surface" aria-hidden="true">
          <span className="font-title-md text-title-md leading-none">{d.getDate()}</span>
          <span className="font-label-sm text-label-sm uppercase">{MONTHS[d.getMonth()]}</span>
        </div>
        <div className="min-w-0 flex-1">
          <span className="sr-only">{nice}</span>
          <h3 className="break-words font-title-md text-title-md text-on-surface">
            With {appt.doctor}
            {appt.done && <span className="ml-2 rounded-full bg-tertiary-container/50 px-2 py-0.5 font-label-sm text-label-sm text-on-tertiary-container">Done</span>}
          </h3>
          <p className="flex items-center gap-1 font-label-md text-label-md text-secondary">
            <Icon name={k.icon} className="text-[16px]" />
            {k.label}
            {meta && ` · ${meta}`}
          </p>
          <p className="font-label-sm text-label-sm text-on-surface-variant">{countdownLabel(appt, now)}</p>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-end gap-1.5">
        {asking ? (
          <>
            <span className="mr-auto font-label-md text-label-md text-on-surface">Delete this appointment?</span>
            <PillButton variant="dark" onClick={() => actions.onDelete(appt)}>
              Yes, delete
            </PillButton>
            <PillButton variant="compactWhite" onClick={() => setAsking(false)}>
              Keep it
            </PillButton>
          </>
        ) : (
          <>
            <PillButton variant="compactWhite" icon="edit" aria-label={`Edit appointment with ${appt.doctor} on ${nice}`} onClick={() => actions.onEdit(appt)}>
              Edit
            </PillButton>
            <PillButton variant="compact" icon={appt.done ? 'undo' : 'check_circle'} aria-label={`${appt.done ? 'Mark not done' : 'Mark done'}: ${appt.doctor}`} onClick={() => actions.onToggle(appt)}>
              {appt.done ? 'Undo' : 'Mark done'}
            </PillButton>
            <PillButton variant="compactWhite" icon="delete" aria-label={`Delete appointment with ${appt.doctor}`} onClick={() => setAsking(true)}>
              Delete
            </PillButton>
          </>
        )}
      </div>
    </li>
  )
}
