import { useRef, useState } from 'react'
import { usePartnerFile } from '../../lib/hooks/usePartnerFile'
import { clipTime } from '../../lib/partnerMedia'
import { Icon } from '../ui'

interface PlayerProps {
  src: string
  durationSec: number
}

/** Compact audio player: play/pause, progress and length. */
export function ClipPlayer({ src, durationSec }: PlayerProps) {
  const audio = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [position, setPosition] = useState(0)
  const [length, setLength] = useState(durationSec)

  const toggle = () => {
    const el = audio.current
    if (!el) return
    if (playing) {
      el.pause()
      return
    }
    const started = el.play() as Promise<void> | undefined
    if (started && typeof started.catch === 'function') started.catch(() => setPlaying(false))
  }
  const shown = playing || position > 0 ? position : length
  return (
    <div className="flex min-w-[11rem] items-center gap-2">
      <button
        type="button"
        aria-label={playing ? 'Pause audio message' : 'Play audio message'}
        onClick={toggle}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary text-on-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        <Icon name={playing ? 'pause' : 'play_arrow'} filled className="text-[24px]" />
      </button>
      <progress
        aria-label="Playback progress"
        max={Math.max(1, length)}
        value={Math.min(position, Math.max(1, length))}
        className="h-2 min-w-0 flex-1 overflow-hidden rounded-full"
      />
      <span className="font-body-sm text-body-sm tabular-nums">
        <span className="sr-only">Length </span>
        {clipTime(shown)}
      </span>
      <audio
        ref={audio}
        src={src}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false)
          setPosition(0)
        }}
        onTimeUpdate={(e) => setPosition(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration
          if (!durationSec && Number.isFinite(d)) setLength(d)
        }}
      />
    </div>
  )
}

/** An audio message: downloads the clip with the auth header, then shows the player. */
export function PartnerClip({ id, durationSec }: { id: string; durationSec: number }) {
  const file = usePartnerFile(id)
  if (file.status === 'loading') return <p role="status" className="font-body-sm text-body-sm">Loading audio…</p>
  if (file.status === 'error') return <p className="font-body-sm text-body-sm">This audio message is not available.</p>
  return <ClipPlayer src={file.url} durationSec={durationSec} />
}
