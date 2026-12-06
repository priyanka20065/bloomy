import { useEffect, useState } from 'react'
import { applyUpdate, subscribeUpdate } from '../../lib/pwa/register'
import { Icon } from '../ui/Icon'

/** Update_Prompt Generated_Copy (Requirement 19.1). */
export const UPDATE_PROMPT_COPY = {
  text: 'Update available',
  reload: 'Reload',
} as const

const FOCUS_RING =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'

export interface UpdatePromptProps {
  /** Update availability source; called with the current state immediately. Defaults to `subscribeUpdate`. */
  subscribe?: (cb: (available: boolean) => void) => () => void
  /** Activates the waiting worker. Defaults to `applyUpdate`. */
  apply?: () => void
}

/**
 * Update_Prompt (Requirements 19.1, 19.2, 19.4, 19.5, 22.7, 22.8, 22.11).
 *
 * A non-blocking bar fixed above the phone BottomNav (same offsets as the toast region) and near
 * the bottom edge on desktop. The polite live region stays mounted at all times and only holds
 * content while an update waits, so the appearance is announced. `Reload` is a native button
 * (keyboard-operable, visible focus ring, 44 px minimum target). Text wraps from 320 px. There
 * is no animation or transition, so nothing moves under Reduced_Motion.
 */
export function UpdatePrompt({ subscribe = subscribeUpdate, apply = applyUpdate }: UpdatePromptProps = {}) {
  const [available, setAvailable] = useState(false)

  useEffect(() => subscribe(setAvailable), [subscribe])

  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className="pointer-events-none fixed inset-x-0 bottom-28 z-[55] min-w-0 px-margin pb-safe lg:bottom-8"
    >
      {available ? (
        <div
          data-testid="update-prompt"
          className="pointer-events-auto mx-auto flex w-full min-w-0 max-w-md flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-hairline bg-surface-container-lowest px-4 py-3 text-on-surface shadow-float"
        >
          <Icon name="system_update" className="shrink-0 text-[20px] text-primary" />
          <p className="min-w-0 flex-1 break-words font-body-md text-body-md">{UPDATE_PROMPT_COPY.text}</p>
          <button
            type="button"
            onClick={() => apply()}
            className={`inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full bg-primary px-space-lg font-label-lg text-label-lg text-on-primary ${FOCUS_RING}`}
          >
            {UPDATE_PROMPT_COPY.reload}
          </button>
        </div>
      ) : null}
    </div>
  )
}
