import { useCallback, useEffect, useRef, useState } from 'react'
import { ProgressBar, PillButton } from '../ui'
import { useReducedMotion } from '../../lib/bunny/motion'
import type { Routine } from '../../data/routines'
import { mmss, prepareActivity, stepIndexAt, type ActivityData } from '../../lib/fitness'

const nowHHmm = (): string => {
  const d = new Date()
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/**
 * Guided routine as a modal dialog. Elapsed time comes from timestamps (so a slow tick never drifts) and a
 * setInterval only triggers re-renders. Escape or Cancel closes without logging; focus returns to the opener.
 */
export function RoutineSession({ routine, onClose, onLog }: { routine: Routine; onClose: () => void; onLog: (data: ActivityData) => Promise<boolean> }) {
  const reduced = useReducedMotion()
  const total = routine.durationMin * 60
  const [elapsedMs, setElapsedMs] = useState(0)
  const [running, setRunning] = useState(true)
  const [phase, setPhase] = useState<'active' | 'saving' | 'logged'>('active')
  const [error, setError] = useState<string | null>(null)
  const acc = useRef(0)
  const startedAt = useRef(Date.now())
  const opener = useRef<Element | null>(document.activeElement)
  const dialog = useRef<HTMLDivElement>(null)
  const elapsedSec = Math.min(total, elapsedMs / 1000)
  const done = elapsedSec >= total

  useEffect(() => {
    if (!running || phase !== 'active') return
    startedAt.current = Date.now()
    const id = setInterval(() => {
      const ms = acc.current + (Date.now() - startedAt.current)
      setElapsedMs(ms)
      if (ms >= total * 1000) {
        acc.current = total * 1000
        setRunning(false)
      }
    }, 250)
    return () => clearInterval(id)
  }, [running, phase, total])

  const pause = () => {
    acc.current += Date.now() - startedAt.current
    setElapsedMs(acc.current)
    setRunning(false)
  }
  const resume = () => setRunning(true)

  useEffect(() => {
    dialog.current?.focus()
    const o = opener.current
    return () => {
      if (o instanceof HTMLElement) o.focus()
    }
  }, [])

  const finish = useCallback(async () => {
    const ms = running ? acc.current + (Date.now() - startedAt.current) : acc.current
    const minutes = Math.max(1, Math.ceil(ms / 60000))
    const p = prepareActivity({
      category: routine.category,
      name: routine.title,
      durationMin: String(minutes),
      intensity: routine.intensity,
      distanceKm: '',
      notes: '',
      time: nowHHmm(),
      routineId: routine.id,
    })
    if ('error' in p) return setError(p.error)
    setRunning(false)
    setPhase('saving')
    setError(null)
    if (await onLog(p.data)) setPhase('logged')
    else {
      setPhase('active')
      setError('We could not save this session. You can try again.')
    }
  }, [routine, running, onLog])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      onClose()
    } else if (e.key === 'Tab' && dialog.current) {
      const f = Array.from(dialog.current.querySelectorAll<HTMLElement>('button:not([disabled])'))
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

  const idx = stepIndexAt(elapsedSec, total, routine.steps.length)
  return (
    <div className="fixed inset-0 z-[58] flex items-end justify-center bg-on-surface/40 p-3 sm:items-center" onKeyDown={onKeyDown}>
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="session-title"
        tabIndex={-1}
        className="max-h-full w-full max-w-md overflow-y-auto rounded-3xl bg-surface-container-lowest p-5 shadow-glow-lg focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
      >
        <h2 id="session-title" className="font-headline-md text-headline-md text-on-surface">
          {routine.title}
        </h2>
        {phase === 'logged' ? (
          <div className="mt-4 flex flex-col gap-3" role="status">
            <p className="font-body-lg text-body-lg text-on-surface">Session saved. That was a lovely bit of movement!</p>
            <PillButton onClick={onClose}>Close</PillButton>
          </div>
        ) : (
          <>
            <p className="mt-1 font-label-md text-label-md text-secondary">
              Step {idx + 1} of {routine.steps.length}
            </p>
            <p className="mt-3 min-h-[3.5rem] font-body-lg text-body-lg text-on-surface" aria-live="polite">
              {done ? 'All done. Take a slow breath, you did it!' : routine.steps[idx]}
            </p>
            <p className="mt-3 text-center font-display-lg-mobile text-display-lg-mobile text-on-surface" data-testid="countdown" aria-label="Time left">
              {mmss(total - elapsedSec)}
            </p>
            <div className="mt-2 flex items-center gap-2">
              {running && !reduced && <span aria-hidden="true" className="h-2 w-2 animate-pulse rounded-full bg-primary" />}
              <ProgressBar className="flex-1" value={total ? elapsedSec / total : 0} label="Session progress" />
            </div>
            {error && (
              <p role="alert" className="mt-3 font-body-sm text-body-sm text-error">
                {error}
              </p>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              {!done &&
                (running ? (
                  <PillButton variant="secondary" icon="pause" onClick={pause}>
                    Pause
                  </PillButton>
                ) : (
                  <PillButton variant="secondary" icon="play_arrow" onClick={resume} disabled={phase === 'saving'}>
                    Resume
                  </PillButton>
                ))}
              <PillButton onClick={() => void finish()} disabled={phase === 'saving'}>
                {done ? 'Finish' : 'Finish early'}
              </PillButton>
              <PillButton variant="ghost" onClick={onClose} disabled={phase === 'saving'}>
                Cancel
              </PillButton>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
