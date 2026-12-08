import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { aiApi } from '../../lib/aiApi'
import { ApiError } from '../../lib/api'
import { isWakeError, WAKE_FRIENDLY_ERROR } from '../../lib/serverWake'
import { useBunnyBus } from '../../lib/bunny/reactionBus'
import {
  MAX_RECORDING_SEC,
  createLiveTranscriber,
  createRecorder,
  extensionFor,
  supportsLiveTranscription,
  type LiveTranscriber,
  type Recorder,
  type RecordingResult,
} from '../../lib/speech'
import { LANGUAGES, fmtDuration } from '../../lib/voice'
import { cn } from '../../lib/cn'
import { Icon, PillButton } from '../ui'

export interface CapturedVoice {
  /** '' when the user must type. */
  transcript: string
  durationSec: number
  /** A LANGUAGES code, e.g. 'en-IN'. */
  language: string
  audio: { blob: Blob; mimeType: string } | null
  source: 'live' | 'ai' | 'typed'
  /** Shown on the review card. */
  notice: string | null
}

type Phase = 'idle' | 'recording' | 'paused' | 'processing'

const AUTO_STOP_NOTICE = 'Recording stopped at 10 minutes.'
const START_ERRORS = {
  permission: 'Microphone access was blocked. You can allow it in your browser settings, or type your entry instead.',
  unsupported: 'Recording is not supported in this browser. You can type your entry instead.',
  failed: 'We could not start the microphone. You can try again or type your entry instead.',
} as const

function aiFailureNotice(e: unknown): string {
  const status = e instanceof ApiError ? e.status : 0
  if (isWakeError(e)) return `${WAKE_FRIENDLY_ERROR} Please type what you said for now.`
  if (status === 503) return 'Transcription is off right now, so please type what you said.'
  if (status === 429) return 'You have reached the transcription limit for now. Please type what you said.'
  return 'We could not turn this recording into text. Please type what you said.'
}

const BARS = [0.55, 0.8, 1, 0.8, 0.55]

export function VoiceRecorder({
  aiTranscribe,
  onCaptured,
  disabled,
}: {
  aiTranscribe: boolean
  onCaptured: (c: CapturedVoice) => void
  disabled?: boolean
}) {
  const bus = useBunnyBus()
  const uid = useId()
  const [language, setLanguage] = useState<string>('en-IN')
  const [phase, setPhase] = useState<Phase>('idle')
  const [seconds, setSeconds] = useState(0)
  const [level, setLevel] = useState(0)
  const [captions, setCaptions] = useState('')
  const [captionsOn, setCaptionsOn] = useState(false)
  const [captionsStopped, setCaptionsStopped] = useState(false)
  const [startError, setStartError] = useState('')
  const [info, setInfo] = useState('')

  const recorderRef = useRef<Recorder | null>(null)
  const transcriberRef = useRef<LiveTranscriber | null>(null)
  const liveTextRef = useRef('')
  const releaseRef = useRef<(() => void) | null>(null)
  const busyRef = useRef(false) // a stop is being handled
  const aliveRef = useRef(true)
  const onCapturedRef = useRef(onCaptured)
  onCapturedRef.current = onCaptured
  const aiRef = useRef(aiTranscribe)
  aiRef.current = aiTranscribe

  const release = useCallback(() => {
    releaseRef.current?.()
    releaseRef.current = null
  }, [])

  const teardown = useCallback(() => {
    recorderRef.current?.dispose()
    recorderRef.current = null
    transcriberRef.current?.dispose()
    transcriberRef.current = null
    release()
  }, [release])

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      teardown()
    }
  }, [teardown])

  const finish = useCallback(
    async (r: RecordingResult | null, lang: string, autoStopped: boolean) => {
      const live = (transcriberRef.current ? transcriberRef.current.stop() : liveTextRef.current).trim()
      transcriberRef.current?.dispose()
      transcriberRef.current = null
      recorderRef.current?.dispose()
      recorderRef.current = null
      release()
      if (!aliveRef.current) return
      setLevel(0)
      const durationSec = r?.durationSec ?? 0
      const audio = r ? { blob: r.blob, mimeType: r.mimeType } : null
      const out = (c: Pick<CapturedVoice, 'transcript' | 'source'> & { notice: string | null }) => {
        busyRef.current = false
        if (!aliveRef.current) return
        setPhase('idle')
        const notice = autoStopped ? [AUTO_STOP_NOTICE, c.notice].filter(Boolean).join(' ') : c.notice
        onCapturedRef.current({ durationSec, language: lang, audio, ...c, notice })
      }
      if (live) return out({ transcript: live, source: 'live', notice: null })
      if (r && aiRef.current) {
        setPhase('processing')
        try {
          const res = await aiApi.transcribe(r.blob, `voice.${extensionFor(r.mimeType)}`, lang)
          const text = (res.text ?? '').trim()
          if (text) return out({ transcript: text, source: 'ai', notice: null })
          return out({ transcript: '', source: 'typed', notice: 'We could not hear any words. Please type what you said.' })
        } catch (e) {
          return out({ transcript: '', source: 'typed', notice: aiFailureNotice(e) })
        }
      }
      if (r) {
        return out({
          transcript: '',
          source: 'typed',
          notice: 'Your browser cannot turn speech into text here. Please type what you said.',
        })
      }
      busyRef.current = false
      setPhase('idle')
      setInfo('Nothing was recorded. Please try again or type your entry instead.')
    },
    [release],
  )

  const start = async () => {
    if (phase !== 'idle' || disabled || busyRef.current) return
    busyRef.current = true
    setStartError('')
    setInfo('')
    setSeconds(0)
    setLevel(0)
    setCaptions('')
    setCaptionsStopped(false)
    liveTextRef.current = ''
    const lang = language
    const recorder = createRecorder({
      maxSeconds: MAX_RECORDING_SEC,
      onTick: (s) => aliveRef.current && setSeconds(s),
      onLevel: (l) => aliveRef.current && setLevel(l),
      onAutoStop: (r) => {
        if (recorderRef.current !== recorder) return
        busyRef.current = true
        void finish(r, lang, true)
      },
    })
    recorderRef.current = recorder
    const res = await recorder.start()
    if (!aliveRef.current) {
      recorder.dispose()
      return
    }
    if (!res.ok) {
      recorder.dispose()
      recorderRef.current = null
      busyRef.current = false
      setStartError(START_ERRORS[res.kind])
      return
    }
    busyRef.current = false
    let on = false
    if (supportsLiveTranscription()) {
      const t = createLiveTranscriber(
        lang,
        (text) => {
          liveTextRef.current = text
          if (aliveRef.current) setCaptions(text)
        },
        () => {
          if (transcriberRef.current !== t) return
          liveTextRef.current = t.text()
          t.dispose()
          transcriberRef.current = null
          if (aliveRef.current) {
            setCaptionsOn(false)
            setCaptionsStopped(true)
          }
        },
      )
      transcriberRef.current = t
      on = t.start()
      if (!on) {
        t.dispose()
        transcriberRef.current = null
      }
    }
    setCaptionsOn(on)
    releaseRef.current = bus.hold('thinking', { line: "I'm listening." })
    setPhase('recording')
  }

  const pause = () => {
    recorderRef.current?.pause()
    transcriberRef.current?.pause()
    setPhase('paused')
  }
  const resume = () => {
    recorderRef.current?.resume()
    transcriberRef.current?.resume()
    setPhase('recording')
  }
  const stop = async () => {
    const recorder = recorderRef.current
    if (!recorder || busyRef.current) return
    busyRef.current = true
    const lang = language
    const r = await recorder.stop()
    if (recorderRef.current !== recorder) return // cancelled or already handled
    await finish(r, lang, false)
  }
  const cancel = () => {
    teardown()
    busyRef.current = false
    setPhase('idle')
    setLevel(0)
    setCaptions('')
  }
  const typeInstead = () =>
    onCaptured({ transcript: '', durationSec: 0, language, audio: null, source: 'typed', notice: null })

  const active = phase === 'recording' || phase === 'paused'
  const langId = `${uid}-lang`

  return (
    <div className="flex flex-col items-center gap-4 text-center">
      <div className="flex items-center gap-2">
        <label htmlFor={langId} className="font-label-lg text-label-lg text-on-surface-variant">
          Language
        </label>
        <select
          id={langId}
          value={language}
          disabled={active || phase === 'processing'}
          onChange={(e) => setLanguage(e.target.value)}
          className="h-10 rounded-full border border-primary-container bg-surface-container-lowest px-3 font-body-md text-body-md text-on-surface disabled:opacity-60"
        >
          {LANGUAGES.map((l) => (
            <option key={l.code} value={l.code}>
              {l.label}
            </option>
          ))}
        </select>
      </div>

      {phase === 'idle' || phase === 'processing' ? (
        <button
          type="button"
          aria-label="Start recording"
          onClick={start}
          disabled={disabled || phase === 'processing'}
          className="flex h-32 w-32 items-center justify-center rounded-full border border-white/60 bg-primary-container text-on-primary-container shadow-glow-lg transition-transform active:scale-95 disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Icon name="mic" filled className="text-[56px]" />
        </button>
      ) : (
        <div
          aria-hidden="true"
          className={cn(
            'flex h-32 w-32 items-center justify-center rounded-full bg-primary-container text-on-primary-container shadow-glow-lg',
            phase === 'recording' && 'motion-safe:animate-pulse',
          )}
        >
          <Icon name={phase === 'recording' ? 'graphic_eq' : 'pause'} filled className="text-[56px]" />
        </div>
      )}

      {active && (
        <>
          <div className="flex items-center gap-3">
            <span className="font-headline-md text-headline-md tabular-nums text-on-surface">
              {fmtDuration(seconds)}
              <span className="font-body-md text-body-md text-on-surface-variant"> of {fmtDuration(MAX_RECORDING_SEC)}</span>
            </span>
            <span aria-hidden="true" className="flex h-6 items-center gap-1">
              {BARS.map((b, i) => (
                <span
                  key={i}
                  className="w-1.5 rounded-full bg-primary-container transition-[height] duration-100"
                  style={{ height: `${Math.round(4 + (phase === 'recording' ? level : 0) * b * 20)}px` }}
                />
              ))}
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {phase === 'recording' ? (
              <PillButton variant="secondary" icon="pause" onClick={pause}>
                Pause
              </PillButton>
            ) : (
              <PillButton variant="secondary" icon="play_arrow" onClick={resume}>
                Resume
              </PillButton>
            )}
            <PillButton variant="primary" icon="stop" onClick={stop}>
              Stop recording
            </PillButton>
            <PillButton variant="ghost" icon="close" onClick={cancel}>
              Cancel recording
            </PillButton>
          </div>
          {(captionsOn || captionsStopped) && (
            <div className="w-full max-w-md rounded-2xl bg-surface-container-low p-3 text-left">
              <p className="font-label-md text-label-md text-on-surface-variant">Live captions</p>
              {captionsOn && (
                <p aria-live="polite" className="mt-1 min-h-[1.5rem] font-body-md text-body-md text-on-surface">
                  {captions || 'Listening…'}
                </p>
              )}
              {captionsStopped && <p className="mt-1 font-body-sm text-body-sm text-on-surface-variant">Live captions stopped.</p>}
            </div>
          )}
        </>
      )}

      {phase === 'processing' && (
        <p role="status" className="font-body-md text-body-md text-on-surface-variant">
          Turning your words into text…
        </p>
      )}
      {startError && (
        <p role="alert" className="max-w-md font-body-md text-body-md text-error">
          {startError}
        </p>
      )}
      {info && (
        <p role="status" className="max-w-md font-body-md text-body-md text-on-surface-variant">
          {info}
        </p>
      )}

      <p className="font-body-sm text-body-sm text-on-surface-variant">Your recording stays on this device unless you choose to keep it.</p>

      {!active && (
        <PillButton variant="ghost" icon="keyboard" onClick={typeInstead} disabled={disabled || phase === 'processing'}>
          Type instead
        </PillButton>
      )}
    </div>
  )
}
