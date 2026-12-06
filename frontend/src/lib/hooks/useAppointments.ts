import { useCallback, useEffect, useMemo, useState } from 'react'
import { useToast } from '../../components/ui/Toast'
import { useBunnyBus } from '../bunny/reactionBus'
import { buildAppointment, icsFileName, splitUpcoming, toICS, type Appointment, type AppointmentFull } from '../appointments'
import { useRecordSet } from './useRecordSet'

/**
 * All appointments (every hub) with add / update / remove / toggleDone / downloadICS. Writes never throw: a toast shows and
 * the call resolves to null / false. `now` ticks every minute so upcoming / past stay right while the page is open.
 */
export function useAppointments() {
  const toast = useToast()
  const bus = useBunnyBus()
  const set = useRecordSet<AppointmentFull>('appointment')
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000)
    return () => clearInterval(t)
  }, [])

  const appointments: Appointment[] = useMemo(
    () =>
      set.items
        .filter((r) => !!r.date)
        .map((r) => ({ ...r.data, id: r.id, date: r.date as string }))
        .sort((a, b) => `${a.date} ${a.time ?? ''}`.localeCompare(`${b.date} ${b.time ?? ''}`)),
    [set.items],
  )
  const { upcoming, past } = useMemo(() => splitUpcoming(appointments, now), [appointments, now])
  const next = upcoming[0] ?? null
  const { create, update: save, remove: del } = set

  const toView = (r: { id: string; date: string | null; data: AppointmentFull }): Appointment => ({ ...r.data, id: r.id, date: r.date as string })

  const add = useCallback(
    async (input: Partial<AppointmentFull>, date: string): Promise<Appointment | null> => {
      const built = buildAppointment({ ...input, hub: input.hub ?? 'general' }, date)
      if ('error' in built) {
        toast.show(built.error, 'error')
        return null
      }
      const saved = await create(built.date, built.data)
      if (!saved) return null
      bus.react('motivational', { line: 'Planning ahead is a kind thing to do for yourself.', durationMs: 3500 })
      return toView(saved)
    },
    [create, toast, bus],
  )
  const update = useCallback(
    async (appt: Appointment, patch: Partial<AppointmentFull>, date?: string): Promise<Appointment | null> => {
      const { id, date: oldDate, ...rest } = appt
      const built = buildAppointment({ ...rest, ...patch }, date ?? oldDate)
      if ('error' in built) {
        toast.show(built.error, 'error')
        return null
      }
      const saved = await save(id, built.date, built.data)
      return saved ? toView(saved) : null
    },
    [save, toast],
  )
  const remove = useCallback((appt: Appointment) => del(appt.id), [del])
  const toggleDone = useCallback((appt: Appointment) => update(appt, { done: !appt.done }), [update])
  const downloadICS = useCallback(
    (appt: Appointment) => {
      if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
        toast.show('Downloads are not available here', 'error')
        return
      }
      const url = URL.createObjectURL(new Blob([toICS(appt, new Date())], { type: 'text/calendar' }))
      const a = document.createElement('a')
      a.href = url
      a.download = icsFileName(appt)
      document.body.appendChild(a)
      a.click()
      a.remove()
      if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url)
    },
    [toast],
  )

  return { appointments, upcoming, past, next, loading: set.loading, error: set.error, reload: set.reload, add, update, remove, toggleDone, downloadICS }
}
