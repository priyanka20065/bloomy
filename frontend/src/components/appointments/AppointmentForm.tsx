import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { APPT_KINDS, APPT_LIMITS, REMIND_OPTIONS, buildAppointment, type Appointment, type AppointmentFull } from '../../lib/appointments'
import { todayISO } from '../../lib/dates'
import { useChosenConditions } from '../../lib/hooks/useChosenConditions'
import { Icon } from '../ui/Icon'
import { PillButton } from '../ui/PillButton'
import { TextInput } from '../ui/TextInput'

export const DURATIONS = [15, 30, 45, 60, 90, 120]
const HUB_OPTIONS = [
  { id: 'general', label: 'General' },
  { id: 'pcos', label: 'PCOS hub' },
  { id: 'liver', label: 'Fatty liver hub' },
]
/** Hub option ids that need the matching condition to be chosen; general is always offered. */
const CONDITION_HUB_OPTIONS: readonly string[] = ['pcos', 'liver']
const FIELD = 'w-full rounded-2xl border border-hairline bg-surface-container-lowest px-4 font-body-lg text-body-lg text-on-surface focus:border-primary-container focus:shadow-ring focus:outline-none'

function Field({ label, htmlFor, hint, children }: { label: string; htmlFor: string; hint?: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1.5 block font-label-lg text-label-lg text-on-surface">
        {label}
      </label>
      {children}
      {hint && <p className="mt-1 font-body-sm text-body-sm text-on-surface-variant">{hint}</p>}
    </div>
  )
}

interface Props {
  appt: Appointment | null
  onClose: () => void
  onAdd: (input: Partial<AppointmentFull>, date: string) => Promise<Appointment | null>
  onUpdate: (appt: Appointment, patch: Partial<AppointmentFull>, date: string) => Promise<Appointment | null>
}

/** Add / edit form as a modal dialog (full screen on phones). Escape or Cancel closes; focus returns to the opener. */
export function AppointmentForm({ appt, onClose, onAdd, onUpdate }: Props) {
  const uid = useId()
  const dialog = useRef<HTMLDivElement>(null)
  const opener = useRef<Element | null>(document.activeElement)
  const [doctor, setDoctor] = useState(appt?.doctor ?? '')
  const [kind, setKind] = useState(appt?.kind ?? 'doctor')
  const [date, setDate] = useState(appt?.date ?? todayISO())
  const [time, setTime] = useState(appt?.time ?? '')
  const [duration, setDuration] = useState(appt?.durationMin != null ? String(appt.durationMin) : '')
  const [place, setPlace] = useState(appt?.place ?? '')
  const [phone, setPhone] = useState(appt?.phone ?? '')
  const [reason, setReason] = useState(appt?.reason ?? '')
  const [questions, setQuestions] = useState<string[]>(appt?.questions ?? [])
  const [draft, setDraft] = useState('')
  const [remind, setRemind] = useState(appt?.remindBefore != null ? String(appt.remindBefore) : '')
  const [hub, setHub] = useState(appt?.hub ?? 'general')
  const chosen = useChosenConditions()
  // Only chosen conditions are offered; an existing appointment keeps its own hub option so editing never changes it silently.
  const hubOptions = HUB_OPTIONS.filter(
    (h) => !CONDITION_HUB_OPTIONS.includes(h.id) || (chosen as readonly string[]).includes(h.id) || h.id === appt?.hub,
  )
  const [notes, setNotes] = useState(appt?.notes ?? '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    dialog.current?.focus()
    const o = opener.current
    return () => {
      if (o instanceof HTMLElement) o.focus()
    }
  }, [])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      onClose()
    } else if (e.key === 'Tab' && dialog.current) {
      const f = Array.from(dialog.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])'))
      if (!f.length) return
      const first = f[0]
      const last = f[f.length - 1]
      if (e.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
  }

  const addQuestion = () => {
    const q = draft.trim()
    if (!q || questions.length >= APPT_LIMITS.questions) return
    setQuestions([...questions, q])
    setDraft('')
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    const patch: Partial<AppointmentFull> = {
      doctor,
      kind: kind as AppointmentFull['kind'],
      time: time || undefined,
      durationMin: duration ? Number(duration) : undefined,
      place: place || undefined,
      phone: phone || undefined,
      reason: reason || undefined,
      // a question typed but not yet added is kept rather than lost
      questions: draft.trim() && questions.length < APPT_LIMITS.questions ? [...questions, draft.trim()] : questions,
      remindBefore: remind ? Number(remind) : undefined,
      hub,
      notes: appt ? notes || undefined : undefined,
    }
    const check = buildAppointment({ ...appt, ...patch }, date)
    if ('error' in check) return setError(check.error)
    setError(null)
    setBusy(true)
    const saved = appt ? await onUpdate(appt, patch, date) : await onAdd(patch, date)
    setBusy(false)
    if (saved) onClose()
  }

  const id = (n: string) => `${uid}-${n}`
  return (
    <div className="fixed inset-0 z-[58] flex items-end justify-center bg-on-surface/40 sm:items-center sm:p-3" onKeyDown={onKeyDown}>
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id('title')}
        tabIndex={-1}
        className="h-full w-full max-w-lg overflow-y-auto overscroll-contain bg-surface-container-lowest px-5 pt-5 shadow-glow-lg focus:outline-none sm:h-auto sm:max-h-full sm:rounded-3xl"
      >
        <h2 id={id('title')} className="font-headline-md text-headline-md text-on-surface">
          {appt ? 'Edit appointment' : 'Add appointment'}
        </h2>
        <form onSubmit={submit} noValidate className="mt-4 flex flex-col gap-space-sm">
          <TextInput label="With" value={doctor} maxLength={APPT_LIMITS.doctor + 20} placeholder="Doctor, clinic or person" onChange={(e) => setDoctor(e.target.value)} />
          <Field label="Type" htmlFor={id('kind')}>
            <select id={id('kind')} className={`${FIELD} h-[52px]`} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
              {APPT_KINDS.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.label}
                </option>
              ))}
            </select>
          </Field>
          <div className="grid grid-cols-1 gap-space-sm sm:grid-cols-2">
            <TextInput label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            <TextInput label="Time" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </div>
          <Field label="Length" htmlFor={id('len')}>
            <select id={id('len')} className={`${FIELD} h-[52px]`} value={duration} onChange={(e) => setDuration(e.target.value)}>
              <option value="">Not set</option>
              {DURATIONS.map((m) => (
                <option key={m} value={m}>
                  {m} minutes
                </option>
              ))}
              {appt?.durationMin != null && !DURATIONS.includes(appt.durationMin) && <option value={appt.durationMin}>{appt.durationMin} minutes</option>}
            </select>
          </Field>
          <TextInput label="Place" value={place} maxLength={APPT_LIMITS.place + 20} onChange={(e) => setPlace(e.target.value)} />
          <TextInput label="Phone" type="tel" value={phone} maxLength={40} onChange={(e) => setPhone(e.target.value)} />
          <Field label="Reason for the visit" htmlFor={id('reason')}>
            <textarea id={id('reason')} rows={3} className={`${FIELD} py-3`} value={reason} maxLength={APPT_LIMITS.reason + 20} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <fieldset className="min-w-0">
            <legend className="mb-1.5 font-label-lg text-label-lg text-on-surface">Questions to ask</legend>
            <ul className="flex flex-col gap-2">
              {questions.map((q, i) => (
                <li key={i} className="flex items-center gap-2">
                  <input
                    aria-label={`Question ${i + 1}`}
                    className={`${FIELD} h-11 min-w-0 flex-1`}
                    value={q}
                    maxLength={APPT_LIMITS.question + 20}
                    onChange={(e) => setQuestions(questions.map((x, j) => (j === i ? e.target.value : x)))}
                  />
                  <button
                    type="button"
                    aria-label={`Remove question ${i + 1}`}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-secondary hover:bg-blush"
                    onClick={() => setQuestions(questions.filter((_, j) => j !== i))}
                  >
                    <Icon name="close" className="text-[20px]" />
                  </button>
                </li>
              ))}
            </ul>
            <div className="mt-2 flex items-center gap-2">
              <input
                aria-label="Add a question"
                placeholder="Add a question"
                className={`${FIELD} h-11 min-w-0 flex-1`}
                value={draft}
                maxLength={APPT_LIMITS.question + 20}
                disabled={questions.length >= APPT_LIMITS.questions}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    addQuestion()
                  }
                }}
              />
              <PillButton variant="micro" icon="add" aria-label="Add question to list" disabled={!draft.trim() || questions.length >= APPT_LIMITS.questions} onClick={addQuestion}>
                Add
              </PillButton>
            </div>
            {questions.length >= APPT_LIMITS.questions && <p className="mt-1 font-body-sm text-body-sm text-on-surface-variant">You have reached {APPT_LIMITS.questions} questions.</p>}
          </fieldset>
          <Field label="Reminder" htmlFor={id('remind')} hint="Your reminder choice is saved now. Bloomly can remind you while the app is open once you turn on appointment reminders in Reminders settings (account menu).">
            <select id={id('remind')} className={`${FIELD} h-[52px]`} value={remind} onChange={(e) => setRemind(e.target.value)}>
              <option value="">No reminder</option>
              {REMIND_OPTIONS.map((r) => (
                <option key={r.minutes} value={r.minutes}>
                  {r.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Show in" htmlFor={id('hub')}>
            <select id={id('hub')} className={`${FIELD} h-[52px]`} value={hub} onChange={(e) => setHub(e.target.value as typeof hub)}>
              {hubOptions.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.label}
                </option>
              ))}
            </select>
          </Field>
          {appt && (
            <Field label="Notes after the visit" htmlFor={id('notes')}>
              <textarea id={id('notes')} rows={3} className={`${FIELD} py-3`} value={notes} maxLength={APPT_LIMITS.notes + 20} onChange={(e) => setNotes(e.target.value)} />
            </Field>
          )}
          {error && (
            <p role="alert" className="font-body-sm text-body-sm text-error">
              {error}
            </p>
          )}
          <div className="sticky bottom-0 -mx-5 mt-1 flex flex-wrap gap-2 border-t border-hairline bg-surface-container-lowest px-5 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pt-3">
            <PillButton type="submit" icon="check" disabled={busy}>
              Save
            </PillButton>
            <PillButton variant="ghost" onClick={onClose}>
              Cancel
            </PillButton>
          </div>
        </form>
      </div>
    </div>
  )
}

