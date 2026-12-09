import { useEffect, useRef, useState } from 'react'
import { createRecorder, type Recorder } from '../../lib/speech'
import { CLIP_MAX_SEC, clampClipSeconds, clipTime } from '../../lib/partnerMedia'
import { PillButton } from '../ui'

export interface RecordedClip {
  blob: Blob
  mimeType: string
  durationSec: number
}

interface Props {
  onDone: (clip: RecordedClip) => void
  onCancel: () => void
  onProblem: (message: string) => void
}

const START_PROBLEMS = {
  permission: 'Microphone access was blocked. You can allow it in your browser settings.',
  unsupported: 'Recording is not supported in this browser.',
  failed: 'We could not start the microphone. Please try again.',
} as const

/** Tap-to-start, tap-to-stop recorder (up to 3 minutes) with a timer and a cancel option. */
export function PartnerClipRecorder({ onDone, onCancel, onProblem }: Props) {
  const [seconds, setSeconds] = useState(0)
  const recorder = useRef<Recorder | null>(null)
  const handlers = useRef({ onDone, onCancel, onProblem })
  handlers.current = { onDone, onCancel, onProblem }

  useEffect(() => {
    let alive = true
    const deliver = (r: { blob: Blob; mimeType: string; durationSec: number } | null) => {
      if (!alive) return
      if (!r) {
        handlers.current.onProblem('Nothing was recorded. Please try again.')
        handlers.current.onCancel()
        return
      }
      handlers.current.onDone({ blob: r.blob, mimeType: r.mimeType, durationSec: clampClipSeconds(r.durationSec) })
    }
    const rec = createRecorder({
      maxSeconds: CLIP_MAX_SEC,
      onTick: (s) => alive && setSeconds(s),
      onAutoStop: deliver,
    })
    recorder.current = rec
    void rec.start().then((res) => {
      if (!alive) {
        rec.dispose()
        return
      }
      if (!res.ok) {
        rec.dispose()
        handlers.current.onProblem(START_PROBLEMS[res.kind])
        handlers.current.onCancel()
      }
    })
    return () => {
      alive = false
      rec.dispose()
    }
  }, [])

  const stop = async () => {
    const rec = recorder.current
    if (!rec) return
    const r = await rec.stop()
    if (r) handlers.current.onDone({ blob: r.blob, mimeType: r.mimeType, durationSec: clampClipSeconds(r.durationSec) })
    else {
      handlers.current.onProblem('Nothing was recorded. Please try again.')
      handlers.current.onCancel()
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-surface-container-low px-3 py-2">
      <span role="timer" aria-label="Recording time" className="font-label-lg text-label-lg tabular-nums text-on-surface">
        {clipTime(seconds)}
        <span className="font-body-sm text-body-sm text-on-surface-variant"> of {clipTime(CLIP_MAX_SEC)}</span>
      </span>
      <PillButton variant="compact" icon="stop" onClick={() => void stop()}>
        Stop recording
      </PillButton>
      <PillButton variant="ghost" icon="close" onClick={() => handlers.current.onCancel()}>
        Cancel recording
      </PillButton>
    </div>
  )
}
