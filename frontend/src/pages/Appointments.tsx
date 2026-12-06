import { useRef, useState } from 'react'
import { AppointmentForm } from '../components/appointments/AppointmentForm'
import { AppointmentItem, NextUpCard, type ApptActions } from '../components/appointments/AppointmentParts'
import { EmptyState, ErrorState, PillButton, Skeleton } from '../components/ui'
import type { Appointment } from '../lib/appointments'
import { useAppointments } from '../lib/hooks/useAppointments'

const PAST_PAGE = 5

export function Appointments() {
  const a = useAppointments()
  const [form, setForm] = useState<{ appt: Appointment | null } | null>(null)
  const [showAllPast, setShowAllPast] = useState(false)
  const now = useRef(new Date())
  now.current = new Date()
  const actions: ApptActions = {
    onEdit: (appt) => setForm({ appt }),
    onToggle: (appt) => void a.toggleDone(appt),
    onDelete: (appt) => void a.remove(appt),
    onCalendar: a.downloadICS,
  }
  const rest = a.upcoming.filter((x) => x.id !== a.next?.id)
  const past = showAllPast ? a.past : a.past.slice(0, PAST_PAGE)
  const empty = !a.loading && !a.error && a.appointments.length === 0
  const heading = (t: string) => <h2 className="mb-2 font-headline-sm text-headline-sm text-on-surface">{t}</h2>
  return (
    <div className="flex min-w-0 flex-col gap-space-lg">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display-lg-mobile text-display-lg-mobile text-on-surface lg:text-display-lg">Appointments</h2>
          <p className="mt-1 font-body-lg text-body-lg text-on-surface-variant">Visits, check-ups and questions to ask.</p>
        </div>
        <PillButton icon="add" onClick={() => setForm({ appt: null })}>
          Add appointment
        </PillButton>
      </div>
      {a.error ? (
        <ErrorState message="We could not load your appointments." onRetry={() => void a.reload()} />
      ) : a.loading ? (
        <div role="status" aria-label="Loading your appointments" className="flex flex-col gap-3 rounded-3xl bg-surface-container-lowest p-space-lg">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : empty ? (
        <EmptyState
          title="Nothing booked"
          description="Add your next visit and the questions you want to ask."
          action={
            <PillButton icon="add" onClick={() => setForm({ appt: null })}>
              Add an appointment
            </PillButton>
          }
        />
      ) : (
        <>
          {a.next && <NextUpCard appt={a.next} now={now.current} actions={actions} />}
          {rest.length > 0 && (
            <section aria-label="Upcoming">
              {heading('Upcoming')}
              <ul className="flex flex-col gap-2">
                {rest.map((x) => (
                  <AppointmentItem key={x.id} appt={x} now={now.current} actions={actions} />
                ))}
              </ul>
            </section>
          )}
          {a.past.length > 0 && (
            <section aria-label="Past">
              {heading('Past')}
              <ul className="flex flex-col gap-2">
                {past.map((x) => (
                  <AppointmentItem key={x.id} appt={x} now={now.current} actions={actions} />
                ))}
              </ul>
              {!showAllPast && a.past.length > PAST_PAGE && (
                <PillButton variant="ghost" className="mt-2" onClick={() => setShowAllPast(true)}>
                  Show more
                </PillButton>
              )}
            </section>
          )}
        </>
      )}
      <p className="font-body-sm text-body-sm text-on-surface-variant">Bloomly keeps your appointments private to your account. It does not give medical advice.</p>
      {form && <AppointmentForm appt={form.appt} onClose={() => setForm(null)} onAdd={a.add} onUpdate={(appt, patch, date) => a.update(appt, patch, date)} />}
    </div>
  )
}
