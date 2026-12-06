/**
 * Browser speech helpers: a MediaRecorder wrapper and a live (Web Speech API) transcriber.
 * Everything is defensive: unsupported browsers and runtime errors never throw; they report through callbacks/results.
 * Reusable by the AI Buddy.
 */

export const MAX_RECORDING_SEC = 600
const MIME_PREFERENCE = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg']

export type RecorderState = 'idle' | 'recording' | 'paused' | 'stopped'
export type RecorderErrorKind = 'permission' | 'unsupported' | 'failed'

export interface RecordingResult {
  blob: Blob
  mimeType: string
  durationSec: number
}

export interface RecorderOptions {
  maxSeconds?: number
  onTick?: (elapsedSec: number) => void
  onState?: (s: RecorderState) => void
  /** Called when the cap was hit and the recorder stopped itself. */
  onAutoStop?: (r: RecordingResult | null) => void
  /** 0..1 input level, a few times a second. Only when an AudioContext is available. */
  onLevel?: (level: number) => void
}

export interface Recorder {
  start(): Promise<{ ok: true } | { ok: false; kind: RecorderErrorKind; message: string }>
  pause(): void
  resume(): void
  stop(): Promise<RecordingResult | null>
  /** Releases the mic and timers without producing a result. */
  dispose(): void
  elapsed(): number
  state(): RecorderState
}

export const supportsRecording = (): boolean =>
  typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined'

export function pickMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return ''
  const is = typeof MediaRecorder.isTypeSupported === 'function' ? (t: string) => MediaRecorder.isTypeSupported(t) : () => true
  return MIME_PREFERENCE.find(is) ?? ''
}

/** File extension for a recorded MIME type. */
export function extensionFor(mime: string): string {
  const m = mime.toLowerCase()
  if (m.includes('webm')) return 'webm'
  if (m.includes('ogg')) return 'ogg'
  if (m.includes('mp4')) return 'm4a'
  if (m.includes('mpeg')) return 'mp3'
  if (m.includes('wav')) return 'wav'
  return 'webm'
}

export function createRecorder(opts: RecorderOptions = {}): Recorder {
  const max = opts.maxSeconds ?? MAX_RECORDING_SEC
  let state: RecorderState = 'idle'
  let stream: MediaStream | null = null
  let rec: MediaRecorder | null = null
  let chunks: Blob[] = []
  let mime = ''
  let accumulatedMs = 0
  let segmentStart = 0
  let timer: ReturnType<typeof setInterval> | null = null
  let lastTick = -1
  let ctx: AudioContext | null = null
  let levelTimer: ReturnType<typeof setInterval> | null = null
  let stopWaiters: Array<(r: RecordingResult | null) => void> = []

  const setState = (s: RecorderState) => {
    state = s
    opts.onState?.(s)
  }
  const elapsedMs = () => accumulatedMs + (state === 'recording' ? Date.now() - segmentStart : 0)
  const elapsed = () => Math.floor(elapsedMs() / 1000)

  const stopTimers = () => {
    if (timer) clearInterval(timer)
    if (levelTimer) clearInterval(levelTimer)
    timer = null
    levelTimer = null
  }
  const releaseMedia = () => {
    stopTimers()
    try {
      stream?.getTracks().forEach((t) => t.stop())
    } catch {
      /* ignore */
    }
    stream = null
    try {
      void ctx?.close()
    } catch {
      /* ignore */
    }
    ctx = null
  }
  const startMeter = () => {
    if (!opts.onLevel || typeof AudioContext === 'undefined' || !stream) return
    try {
      ctx = new AudioContext()
      const src = ctx.createMediaStreamSource(stream)
      const an = ctx.createAnalyser()
      an.fftSize = 256
      src.connect(an)
      const buf = new Uint8Array(an.fftSize)
      levelTimer = setInterval(() => {
        if (state !== 'recording') return opts.onLevel?.(0)
        an.getByteTimeDomainData(buf)
        let peak = 0
        for (const v of buf) peak = Math.max(peak, Math.abs(v - 128))
        opts.onLevel?.(Math.min(1, peak / 64))
      }, 120)
    } catch {
      /* the meter is optional */
    }
  }
  const finish = () => {
    const durationSec = Math.max(0, Math.round(accumulatedMs / 1000))
    const type = rec?.mimeType || mime || 'audio/webm'
    const result = chunks.length ? { blob: new Blob(chunks, { type }), mimeType: type, durationSec } : null
    releaseMedia()
    rec = null
    setState('stopped')
    const waiters = stopWaiters
    stopWaiters = []
    waiters.forEach((w) => w(result))
    return result
  }
  const requestStop = (): void => {
    if (!rec || rec.state === 'inactive') {
      finish()
      return
    }
    if (state === 'recording') accumulatedMs += Date.now() - segmentStart
    try {
      rec.stop() // onstop → finish()
    } catch {
      finish()
    }
  }

  return {
    elapsed,
    state: () => state,
    async start() {
      if (!supportsRecording()) return { ok: false, kind: 'unsupported', message: 'Recording is not supported in this browser.' }
      if (state === 'recording' || state === 'paused') return { ok: true }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      } catch (e) {
        const name = (e as { name?: string } | null)?.name ?? ''
        const denied = name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError'
        return { ok: false, kind: denied ? 'permission' : 'failed', message: denied ? 'Microphone access was blocked.' : 'Could not start the microphone.' }
      }
      try {
        mime = pickMimeType()
        rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream)
        chunks = []
        accumulatedMs = 0
        lastTick = -1
        rec.ondataavailable = (ev: BlobEvent) => {
          if (ev.data && ev.data.size > 0) chunks.push(ev.data)
        }
        rec.onstop = () => {
          finish()
        }
        rec.onerror = () => {
          requestStop()
        }
        rec.start(1000)
      } catch {
        releaseMedia()
        rec = null
        return { ok: false, kind: 'failed', message: 'Could not start recording.' }
      }
      segmentStart = Date.now()
      setState('recording')
      timer = setInterval(() => {
        const e = elapsed()
        if (e !== lastTick) {
          lastTick = e
          opts.onTick?.(e)
        }
        if (e >= max && state === 'recording') {
          const done = new Promise<RecordingResult | null>((res) => stopWaiters.push(res))
          requestStop()
          void done.then((r) => opts.onAutoStop?.(r))
        }
      }, 250)
      startMeter()
      return { ok: true }
    },
    pause() {
      if (state !== 'recording' || !rec) return
      try {
        rec.pause()
      } catch {
        /* keep going; the elapsed time still stops */
      }
      accumulatedMs += Date.now() - segmentStart
      setState('paused')
    },
    resume() {
      if (state !== 'paused' || !rec) return
      try {
        rec.resume()
      } catch {
        /* ignore */
      }
      segmentStart = Date.now()
      setState('recording')
    },
    stop() {
      if (state !== 'recording' && state !== 'paused') return Promise.resolve(null)
      const p = new Promise<RecordingResult | null>((res) => stopWaiters.push(res))
      requestStop()
      return p
    },
    dispose() {
      if (rec) {
        rec.ondataavailable = null
        rec.onstop = null
        rec.onerror = null
        try {
          if (rec.state !== 'inactive') rec.stop()
        } catch {
          /* ignore */
        }
      }
      rec = null
      releaseMedia()
      const waiters = stopWaiters
      stopWaiters = []
      waiters.forEach((w) => w(null))
      state = 'idle'
    },
  }
}

/* ---------------------------- live transcription ---------------------------- */

interface SpeechRecognitionLike {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((e: any) => void) | null
  onerror: ((e: any) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}
type SpeechCtor = new () => SpeechRecognitionLike

const speechCtor = (): SpeechCtor | null => {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { SpeechRecognition?: SpeechCtor; webkitSpeechRecognition?: SpeechCtor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}
export const supportsLiveTranscription = (): boolean => speechCtor() !== null

export interface LiveTranscriber {
  start(): boolean
  pause(): void
  resume(): void
  /** Stops listening and returns the final text. */
  stop(): string
  dispose(): void
  /** Final text plus the current interim phrase. */
  text(): string
}

export function createLiveTranscriber(lang: string, onText?: (text: string) => void, onError?: (code: string) => void): LiveTranscriber {
  const Ctor = speechCtor()
  let rec: SpeechRecognitionLike | null = null
  let finalText = ''
  let interim = ''
  let wanted = false
  let disposed = false

  const text = () => `${finalText}${interim}`.replace(/\s+/g, ' ').trim()
  const emit = () => onText?.(text())

  const spawn = (): boolean => {
    if (!Ctor || disposed) return false
    try {
      const r = new Ctor()
      r.lang = lang
      r.continuous = true
      r.interimResults = true
      r.onresult = (e) => {
        let fin = ''
        let tmp = ''
        for (let i = e.resultIndex ?? 0; i < e.results.length; i++) {
          const res = e.results[i]
          const t = String(res[0]?.transcript ?? '')
          if (res.isFinal) fin += t.endsWith(' ') ? t : `${t} `
          else tmp += t
        }
        finalText += fin
        interim = tmp
        emit()
      }
      r.onerror = (e) => {
        const code = String(e?.error ?? 'error')
        if (code === 'not-allowed' || code === 'service-not-allowed' || code === 'audio-capture' || code === 'network') wanted = false
        if (code !== 'no-speech' && code !== 'aborted') onError?.(code)
      }
      r.onend = () => {
        interim = ''
        rec = null
        // Browsers end continuous sessions on their own after silence: restart while the user still wants captions.
        if (wanted && !disposed) spawn()
      }
      rec = r
      r.start()
      return true
    } catch {
      rec = null
      return false
    }
  }
  const halt = () => {
    wanted = false
    const r = rec
    rec = null
    if (!r) return
    r.onresult = null
    r.onerror = null
    r.onend = null
    try {
      r.stop()
    } catch {
      /* ignore */
    }
    // Keep what was already heard (an unfinished phrase counts).
    if (interim) {
      finalText += `${interim} `
      interim = ''
    }
  }
  return {
    text,
    start() {
      finalText = ''
      interim = ''
      wanted = true
      const ok = spawn()
      if (!ok) wanted = false
      return ok
    },
    pause() {
      halt()
      emit()
    },
    resume() {
      if (wanted || disposed) return
      wanted = true
      if (!spawn()) wanted = false
    },
    stop() {
      halt()
      emit()
      return text()
    },
    dispose() {
      disposed = true
      halt()
    },
  }
}
