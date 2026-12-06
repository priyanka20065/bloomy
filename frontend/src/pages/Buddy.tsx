import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Icon } from '../components/ui'
import { ACCENT_CLASSES, type Accent } from '../components/ui/accents'
import { BunnyCharacter } from '../components/bunny/BunnyCharacter'
import { HubTiles } from './HubPage'
import { cn } from '../lib/cn'
import { useAuth } from '../lib/auth'
import { pickLine } from '../lib/bunny/lines'
import { useBunnyBus, useBunnySnapshot } from '../lib/bunny/reactionBus'

/**
 * AI Buddy landing at /buddy. The Bunny hero greets the user and its primary actions link into the real
 * Phase 9 tools (Requirement 1.6, design "Buddy landing"). Nothing here invents an assistant reply or saves
 * a sample memory: replies come only from /buddy/chat and /buddy/voice-assistant, and memories are saved
 * only on /buddy/remember-this.
 */

/** Line of the Thinking hold while Buddy_Listening is active (7.4). */
const LISTENING_LINE = 'Hmm, let me listen carefully…'

export const BUDDY_GREETING_LINE = 'Chat, talk, keep a note, or check in. Pick a tool below. 🌸'
export const BUDDY_MIC_HINT = 'This mic only shows Bunny listening. Nothing is recorded here.'

interface BuddyTool {
  to: string
  icon: string
  title: string
  description: string
  accent: Accent
}

/** The landing's primary actions, each pointing at a concrete Phase 9 route. */
export const BUDDY_TOOLS: readonly BuddyTool[] = [
  { to: '/buddy/chat', icon: 'chat_bubble', title: 'Chat with Bunny', description: 'Type a message and read Bunny’s replies.', accent: 'lavender' },
  {
    to: '/buddy/voice-assistant',
    icon: 'mic',
    title: 'Talk with Bunny',
    description: 'Speak or type a message. No audio is stored.',
    accent: 'rose',
  },
  {
    to: '/buddy/remember-this',
    icon: 'bookmark_heart',
    title: 'Remember this',
    description: 'Keep personal notes you want Bunny to hold on to.',
    accent: 'peach',
  },
  {
    to: '/buddy/daily-check-in',
    icon: 'edit_note',
    title: 'Daily check-in',
    description: 'Note your mood, energy, and a short reflection.',
    accent: 'sage',
  },
]

export function Buddy() {
  const { user } = useAuth()
  const first = user?.name.split(' ')[0] ?? 'there'
  const [mic, setMic] = useState(false)
  const [chime, setChime] = useState(false)
  const bus = useBunnyBus()
  const snapshot = useBunnySnapshot()

  // Hold Thinking while listening (7.4). The cleanup releases it when the mic turns off and on unmount;
  // the release handle is idempotent, so StrictMode's extra effect run leaves no hold behind.
  useEffect(() => {
    if (!mic) return
    return bus.hold('thinking', { line: LISTENING_LINE })
  }, [mic, bus])

  // Talking fires from the click that turns the mic off (7.5), so mount and StrictMode never trigger it.
  // It is a Timed_Reaction, which sits above the hold until the effect cleanup releases the hold.
  const toggleMic = () => {
    const next = !mic
    if (!next) bus.react('talking', { line: pickLine('talking') })
    setMic(next)
  }

  return (
    <>
      <div className="grid grid-cols-1 items-start gap-space-lg lg:grid-cols-2">
        <section
          aria-label="Bunny"
          className="relative flex min-w-0 flex-col items-center overflow-hidden rounded-3xl bg-surface-container-low p-5 text-center shadow-[0_12px_28px_-6px_rgba(239,185,207,0.28)]"
        >
          <div aria-hidden="true" className="pointer-events-none absolute -left-12 -top-12 h-40 w-40 rounded-full bg-primary-container/35 blur-3xl" />
          <div aria-hidden="true" className="pointer-events-none absolute -bottom-10 -right-10 h-48 w-48 rounded-full bg-secondary-container/40 blur-3xl" />
          <div className="relative mb-3 inline-flex items-center gap-1.5 rounded-full bg-surface-container-lowest/90 px-3 py-1 shadow-sm backdrop-blur-md">
            <span className="relative flex h-2 w-2">
              <span className={cn('absolute inline-flex h-full w-full rounded-full bg-primary opacity-75', mic && 'animate-ping motion-reduce:animate-none')} />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-primary" />
            </span>
            <span className="font-label-sm text-label-sm uppercase tracking-wider text-primary">{mic ? 'Listening in sanctuary' : 'Here in the sanctuary'}</span>
          </div>
          <div className="relative mb-3 h-44 w-44">
            <div className="absolute inset-2 scale-105 animate-pulse rounded-full bg-gradient-to-tr from-primary-fixed-dim/50 via-secondary-container/40 to-tertiary-fixed/30 blur-xl motion-reduce:animate-none" />
            <BunnyCharacter
              interactive
              frame="circle"
              line="host"
              size={176}
              className="z-10 max-w-full rounded-full shadow-[0_8px_24px_rgba(111,87,110,0.18)]"
            />
            <button
              type="button"
              aria-label="Play bunny gentle chime"
              onClick={() => {
                setChime(true)
                setTimeout(() => setChime(false), 300)
              }}
              className={cn(
                'absolute bottom-1 right-2 z-20 flex h-9 w-9 items-center justify-center rounded-full bg-surface-container-lowest text-primary shadow-md transition-transform hover:scale-110 active:scale-95',
                chime && 'scale-125',
              )}
            >
              <Icon name="volume_up" className="text-[18px]" />
            </button>
          </div>
          <div className="relative max-w-xs rounded-2xl bg-surface-container-lowest px-4 py-3 text-on-surface shadow-sm">
            <div aria-hidden="true" className="absolute -top-2 left-1/2 h-4 w-4 -translate-x-1/2 rotate-45 rounded-sm bg-surface-container-lowest" />
            <p className="relative z-10 break-words font-headline-sm text-headline-sm">“Hi {first}!”</p>
            <p className="relative z-10 mt-0.5 break-words font-body-sm text-body-sm text-on-surface-variant">{snapshot.line ?? BUDDY_GREETING_LINE}</p>
          </div>
          <div className="mt-5 flex w-full flex-col items-center gap-2 rounded-2xl bg-surface-container/80 p-3">
            <button
              type="button"
              aria-label="Activate voice memory"
              aria-pressed={mic}
              onClick={toggleMic}
              className={cn(
                'flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full bg-primary text-on-primary shadow-[0_4px_16px_rgba(124,82,101,0.35)] transition-all hover:scale-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary active:scale-95',
                mic && 'ring-4 ring-primary-container',
              )}
            >
              <Icon name="mic" className="text-[22px]" />
            </button>
            <p className="font-label-sm text-label-sm text-on-surface-variant">
              {BUDDY_MIC_HINT}{' '}
              <Link to="/buddy/voice-assistant" className="font-semibold text-primary underline underline-offset-2">
                Open the Voice Assistant
              </Link>{' '}
              to talk with Bunny.
            </p>
          </div>
        </section>

        <section aria-labelledby="buddy-tools-heading" className="flex min-w-0 flex-col gap-space-md">
          <h2 id="buddy-tools-heading" className="px-1 font-headline-sm text-headline-sm text-on-surface">
            What would you like to do?
          </h2>
          <ul className="flex flex-col gap-space-md">
            {BUDDY_TOOLS.map((t) => (
              <li key={t.to}>
                <Link
                  to={t.to}
                  className="flex min-h-11 items-center gap-3 rounded-3xl bg-surface-container-lowest p-5 shadow-[0_8px_20px_rgba(239,185,207,0.18)] transition-transform focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary active:scale-95 motion-reduce:transition-none"
                >
                  <span className={cn('flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl', ACCENT_CLASSES[t.accent])}>
                    <Icon name={t.icon} className="text-[24px]" />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="break-words font-title-md text-title-md text-on-surface">{t.title}</span>
                    <span className="break-words font-body-sm text-body-sm text-on-surface-variant">{t.description}</span>
                  </span>
                  <Icon name="chevron_right" className="text-[20px] text-on-surface-variant" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <HubTiles tab="buddy" />
    </>
  )
}
