/**
 * Hydration at /nutrition/hydration: glass-by-glass logging, goal, reminder schedule, history and streak.
 * Reminders are saved to the profile only; notifications are delivered in Phase 10.
 */
import { useState } from 'react'
import { Card, EmptyState, ErrorState, Icon, LoadingState, PillButton, SectionHeader } from '../components/ui'
import { useToast } from '../components/ui/Toast'
import { WaterBottle } from '../components/nutrition/WaterBottle'
import { WaitingBadge } from '../components/offline/WaitingBadge'
import { Chart } from '../components/wellness/Chart'
import { Disclaimer, SelectField, checkNumber } from '../components/wellness/Fields'
import { TextInput } from '../components/ui/TextInput'
import { useAuth } from '../lib/auth'
import { parseISO } from '../lib/dates'
import { GLASS_ML, GOAL_MAX, GOAL_MIN, MAX_LOG_ML, useHydration } from '../lib/hooks/useHydration'
import type { WaterReminders } from '../lib/profile'

const DEFAULT_REMINDERS: WaterReminders = { enabled: false, everyMin: 90, from: '08:00', to: '21:00' }
const EVERY = [30, 45, 60, 90, 120, 180, 240]
const day = (iso: string, o: Intl.DateTimeFormatOptions) => parseISO(iso).toLocaleDateString(undefined, o)

function GoalEditor({ goal, onSave }: { goal: number; onSave: (ml: number) => Promise<string | null> }) {
  const [raw, setRaw] = useState(String(goal))
  const [err, setErr] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaved(false)
    const bad = !raw.trim() ? 'Enter a goal in ml' : checkNumber(raw, 'Daily goal', GOAL_MIN, GOAL_MAX, true)
    setErr(bad)
    if (bad) return
    const e2 = await onSave(Number(raw))
    setErr(e2)
    setSaved(!e2)
  }
  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-wrap items-end gap-2" noValidate>
      <TextInput className="min-w-[10rem] flex-1" label="Daily goal (ml)" inputMode="numeric" value={raw} error={err ?? undefined} onChange={(e) => { setRaw(e.target.value); setSaved(false) }} />
      <PillButton type="submit" variant="compactPlum" className="mb-0.5">
        Save goal
      </PillButton>
      {saved && (
        <span role="status" className="font-label-md text-label-md text-tertiary">
          Goal saved
        </span>
      )}
    </form>
  )
}

function ReminderCard({ current }: { current: WaterReminders | undefined }) {
  const { patchProfile } = useAuth()
  const toast = useToast()
  const [r, setR] = useState<WaterReminders>(current ?? DEFAULT_REMINDERS)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (r.from >= r.to) return setErr('Start time must be before end time.')
    setErr(null)
    setBusy(true)
    try {
      await patchProfile({ waterReminders: r })
      toast.show('Reminder schedule saved')
    } catch (x) {
      setErr(x instanceof Error ? x.message : 'Could not save the schedule')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card className="!rounded-xl !p-space-lg" aria-label="Reminders">
      <SectionHeader icon="notifications" accent="lavender" title="Reminder schedule" />
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-space-sm" noValidate>
        <label className="flex items-center gap-2 font-label-lg text-label-lg text-on-surface">
          <input type="checkbox" checked={r.enabled} onChange={(e) => setR({ ...r, enabled: e.target.checked })} className="h-5 w-5 accent-primary" />
          Remind me to drink water
        </label>
        <SelectField label="Remind me every" value={String(r.everyMin)} onChange={(v) => setR({ ...r, everyMin: Number(v) })}>
          {(EVERY.includes(r.everyMin) ? EVERY : [...EVERY, r.everyMin].sort((a, b) => a - b)).map((m) => (
            <option key={m} value={m}>
              {m < 60 ? `${m} minutes` : m % 60 === 0 ? `${m / 60} ${m === 60 ? 'hour' : 'hours'}` : `${m} minutes`}
            </option>
          ))}
        </SelectField>
        <div className="grid grid-cols-2 gap-space-sm">
          <TextInput label="From" type="time" value={r.from} onChange={(e) => setR({ ...r, from: e.target.value })} />
          <TextInput label="Until" type="time" value={r.to} onChange={(e) => setR({ ...r, to: e.target.value })} />
        </div>
        {err && (
          <p role="alert" className="font-body-sm text-body-sm text-error">
            {err}
          </p>
        )}
        <PillButton type="submit" variant="compact" disabled={busy} className="self-start">
          Save schedule
        </PillButton>
        <Disclaimer>Your water schedule is saved with your profile. Bloomly can remind you while the app is open once you turn on reminders in Reminders settings (account menu).</Disclaimer>
      </form>
    </Card>
  )
}

export function Hydration() {
  const h = useHydration()
  // After the first successful load, a background reload (a confirmed waiting entry, Requirement 13.3)
  // keeps the page and its form state on screen instead of the loading state.
  const [shown, setShown] = useState(false)
  if (!shown && !h.loading && !h.error) setShown(true)
  const [custom, setCustom] = useState('')
  const [customErr, setCustomErr] = useState<string | null>(null)
  const glasses = Math.max(1, Math.ceil(h.goal / GLASS_ML))
  const filled = Math.floor(h.total / GLASS_ML)
  const pct = Math.min(100, Math.round((h.total / h.goal) * 100))
  const reached = h.total >= h.goal
  const streakText =
    h.streak === 0
      ? 'A new streak starts the day you reach your goal. Every glass counts.'
      : `${h.streak} ${h.streak === 1 ? 'day' : 'days'} in a row reaching your goal. Lovely!`

  const addCustom = async (e: React.FormEvent) => {
    e.preventDefault()
    const bad = !custom.trim() ? 'Enter an amount in ml' : checkNumber(custom, 'Amount', 1, MAX_LOG_ML, true)
    setCustomErr(bad)
    if (bad) return
    // A saved or queued log clears the field; a failed one keeps the amount so the person can try again.
    if (await h.addMl(Number(custom))) setCustom('')
  }

  return (
    <>
      <div className="min-w-0">
        <h2 className="font-display-lg-mobile text-display-lg-mobile text-on-surface lg:text-display-lg">Hydration</h2>
        <p className="mt-1 font-body-lg text-body-lg text-on-surface-variant">Steady sips through the day. Log a glass whenever you drink.</p>
      </div>
      {h.error ? (
        <ErrorState message={`Could not load your water log. ${h.error}`} onRetry={() => void h.reload()} />
      ) : h.loading && !shown ? (
        <LoadingState message="Filling your bottle..." />
      ) : (
        <div className="grid grid-cols-1 items-start gap-space-lg lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
          <div className="flex min-w-0 flex-col gap-space-lg">
            <Card className="!rounded-xl !p-space-lg" aria-label="Today's water">
              <SectionHeader icon="water_drop" accent="mist" title="Today" right={<span className="font-label-lg text-label-lg text-secondary">{pct}% of goal</span>} />
              <div className="flex flex-col items-center gap-space-md sm:flex-row sm:items-center">
                <WaterBottle ml={h.total} goal={h.goal} />
                <div className="flex w-full flex-1 flex-col gap-space-sm">
                  <p className="font-headline-sm text-headline-sm text-on-surface">
                    <span data-testid="hydration-total">{h.total.toLocaleString()}</span> <span className="font-body-md text-body-md text-on-surface-variant">/ {h.goal.toLocaleString()} ml</span>
                  </p>
                  {reached && (
                    <p role="status" className="flex items-center gap-1.5 font-label-lg text-label-lg text-tertiary">
                      <Icon name="celebration" className="text-[18px]" /> Goal reached today. Well done!
                    </p>
                  )}
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Glasses">
                    {Array.from({ length: Math.min(glasses, 24) }, (_, i) => (
                      <span key={i} aria-hidden="true" className={i < filled ? 'text-primary' : 'text-surface-container-highest'}>
                        <Icon name="water_full" filled={i < filled} className="text-[26px]" />
                      </span>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <PillButton variant="compact" icon="local_drink" onClick={() => void h.addMl(GLASS_ML)}>
                      Add a glass ({GLASS_ML} ml)
                    </PillButton>
                    <PillButton variant="compactWhite" icon="undo" disabled={!h.canUndo} onClick={() => void h.undoLast()}>
                      Undo last
                    </PillButton>
                  </div>
                  <form onSubmit={(e) => void addCustom(e)} className="flex flex-wrap items-end gap-2" noValidate>
                    <TextInput className="min-w-[9rem] flex-1" label="Custom amount (ml)" inputMode="numeric" value={custom} error={customErr ?? undefined} onChange={(e) => setCustom(e.target.value)} />
                    <PillButton type="submit" variant="compactPlum" className="mb-0.5">
                      Add amount
                    </PillButton>
                  </form>
                </div>
              </div>
            </Card>
            <Card className="!rounded-xl !p-space-lg" aria-label="Today's entries">
              <SectionHeader icon="list" accent="rose" title="Today's entries" />
              {h.items.length === 0 && h.waiting.length === 0 ? (
                <p className="font-body-md text-body-md text-on-surface-variant">No water logged yet today. A glass is a good start.</p>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {/* Waiting entries (newest first, like the list below) carry the marker and no controls until Replay confirms them. */}
                  {[...h.waiting].reverse().map((e) => (
                    <li key={`waiting-${e.clientId}`} data-testid="waiting-entry" className="flex min-h-[2.25rem] flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-2xl bg-surface-container-low px-3 py-2">
                      <span className="font-label-lg text-label-lg text-on-surface">
                        {Number(e.data.ml).toLocaleString()} ml
                        {e.queuedAt && <span className="ml-2 font-label-sm text-label-sm text-secondary">{new Date(e.queuedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>}
                      </span>
                      <WaitingBadge />
                    </li>
                  ))}
                  {h.items.map((r) => (
                    <li key={r.id} className="flex items-center justify-between rounded-2xl bg-surface-container-low px-3 py-2">
                      <span className="font-label-lg text-label-lg text-on-surface">
                        {Number(r.data.ml).toLocaleString()} ml
                        {r.createdAt && <span className="ml-2 font-label-sm text-label-sm text-secondary">{new Date(r.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>}
                      </span>
                      <button type="button" aria-label={`Delete ${Number(r.data.ml)} ml entry`} onClick={() => void h.remove(r.id)} className="flex h-9 w-9 items-center justify-center rounded-full text-secondary hover:bg-surface-container-high">
                        <Icon name="delete" className="text-[20px]" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card className="!rounded-xl !p-space-lg" aria-label="History">
              <SectionHeader icon="history" accent="lavender" title="Last 14 days" />
              <p className="mb-2 font-body-md text-body-md text-on-surface" data-testid="streak">
                {streakText}
              </p>
              {h.series.every((d) => d.ml === 0) ? (
                <EmptyState bunny={false} title="No history yet" description="Your last two weeks will appear here as you log water." />
              ) : (
                <>
                  <Chart title="Water per day" unit="ml" max={Math.max(h.goal, ...h.series.map((d) => d.ml))} points={h.series.map((d) => ({ label: day(d.date, { day: 'numeric', month: 'short' }), value: d.ml || null }))} />
                  <ul className="mt-3 grid grid-cols-1 gap-1 sm:grid-cols-2">
                    {[...h.series].reverse().map((d) => (
                      <li key={d.date} className="flex items-center justify-between rounded-xl bg-surface-container-low px-3 py-1.5 font-label-md text-label-md text-on-surface-variant">
                        <span>{day(d.date, { weekday: 'short', day: 'numeric', month: 'short' })}</span>
                        <span className="flex items-center gap-1.5">
                          {d.ml.toLocaleString()} ml
                          {d.met && (
                            <span className="flex items-center gap-0.5 text-tertiary" title="Goal met">
                              <Icon name="check_circle" filled className="text-[16px]" />
                              <span className="sr-only">Goal met</span>
                            </span>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </Card>
          </div>
          <div className="flex min-w-0 flex-col gap-space-lg">
            <Card className="!rounded-xl !p-space-lg" aria-label="Daily goal">
              <SectionHeader icon="flag" accent="sage" title="Daily goal" />
              <GoalEditor goal={h.goal} onSave={h.setGoal} />
              <Disclaimer className="mt-2">A common starting point is around 2 litres a day, but your needs depend on climate, activity and health. Follow your doctor's advice if you have been given a limit.</Disclaimer>
            </Card>
            <ReminderCard key={JSON.stringify(h.reminders ?? null)} current={h.reminders} />
          </div>
        </div>
      )}
    </>
  )
}
