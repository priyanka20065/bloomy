import { SectionHeader } from '../components/ui/SectionHeader'
import { Tile, TileGrid } from '../components/ui/Tile'
import { getToken } from '../lib/api'
import { useOptionalProfile } from '../lib/auth'
import { usePartnerUnread } from '../lib/hooks/usePartnerUnread'
import { HUBS, healthModulesFor, type HubDef } from '../lib/nav'
import { cycleFeaturesEnabled } from '../lib/sex'

/** Module tile grid for one tab. Rendered at the bottom of each tab's dashboard page. */
export function HubTiles({ tab }: { tab: HubDef['tab'] }) {
  const hub = HUBS[tab]
  const unread = usePartnerUnread(tab === 'life' && getToken() !== null)
  const profile = useOptionalProfile()
  // Condition hubs (PCOS, Fatty liver, ...) are listed only for users who chose them.
  const modules = tab === 'health' ? healthModulesFor(profile) : hub.modules
  const description =
    tab === 'health' && !cycleFeaturesEnabled(profile) ? 'Track your symptoms, sleep and care routines in one gentle place.' : hub.description
  return (
    <section aria-label="Modules">
      <SectionHeader icon="grid_view" eyebrow={hub.headline} title="Explore" />
      <p className="-mt-2 mb-4 font-body-md text-body-md text-on-surface-variant">{description}</p>
      <TileGrid>
        {modules.map((m) => (
          <Tile key={m.slug} to={`/${tab}/${m.slug}`} icon={m.icon} title={m.title} subtitle={m.subtitle} accent={m.accent} badge={m.slug === 'partner' && unread > 0 ? `${unread} new` : undefined} />
        ))}
      </TileGrid>
    </section>
  )
}
