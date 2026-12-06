import { useId } from 'react'
import { UNAVAILABLE_BODY, UNAVAILABLE_TITLE } from '../../lib/companionCopy'
import { Icon } from '../ui'

/**
 * The Assistant_Unavailable_State (Requirements 4.5, 4.6, 5.6). Static, truthful copy only: it never shows
 * anything styled or worded as an assistant reply.
 */
export function AssistantUnavailable() {
  const id = useId()
  return (
    <section
      aria-labelledby={id}
      className="flex min-w-0 items-start gap-3 rounded-3xl bg-secondary-container/60 px-4 py-3 text-on-surface"
    >
      <Icon name="cloud_off" className="mt-0.5 text-[20px] text-secondary" />
      <div className="min-w-0">
        <h3 id={id} className="font-title-md text-title-md">
          {UNAVAILABLE_TITLE}
        </h3>
        <p className="break-words font-body-md text-body-md text-on-surface-variant">{UNAVAILABLE_BODY}</p>
      </div>
    </section>
  )
}
