import { cn } from '../../lib/cn'
import { Icon } from '../ui/Icon'

/** Waiting_Marker text shown on a Queued_Entry (Req 13.4). */
export const WAITING_TO_SYNC = 'Waiting to sync'

/**
 * Small inline chip marking an entry that is queued on the device. The text is
 * always visible so the state is never carried by color alone (Req 22.10);
 * the icon is decorative. No motion.
 */
export function WaitingBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex max-w-full flex-wrap items-center gap-1 rounded-full bg-secondary-container/60 px-2.5 py-0.5 font-label-sm text-label-sm font-bold text-on-secondary-container',
        className,
      )}
    >
      <Icon name="schedule" className="shrink-0 text-[14px]" />
      <span className="min-w-0 break-words">{WAITING_TO_SYNC}</span>
    </span>
  )
}
