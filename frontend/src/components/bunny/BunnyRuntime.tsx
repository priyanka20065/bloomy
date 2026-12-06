/**
 * BunnyRuntime: the bunny's app-wide jobs, mounted once in `AppLayout` (Req 5.5, 5.6, 8.4, 8.5, 8.7, 11.3).
 *
 * - Keeps the Reaction_Bus Ambient_State in step with the clock and cycle settings.
 * - Runs the Unlock_Engine (`useUnlockEngine`): syncs records, writes progress and unlocks to the profile,
 *   and shows the unlock toast and `excited` reaction.
 * - Hosts the single Bunny_Announcer live region.
 *
 * Must render inside `AuthProvider` and `ToastProvider`. The Unlock_Engine calls `GET /api/records/*`,
 * `GET /api/me` and `PATCH /api/me/profile` for the signed-in user, so mount it only once.
 */
import { useAmbientSync } from '../../lib/bunny/ambient'
import { useUnlockEngine } from '../../lib/bunny/useUnlockEngine'
import { BunnyAnnouncer } from './BunnyAnnouncer'

export function BunnyRuntime() {
  useAmbientSync()
  useUnlockEngine()
  return <BunnyAnnouncer />
}
