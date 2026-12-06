import { SectionHeader } from '../components/ui/SectionHeader'
import { Tile, TileGrid } from '../components/ui/Tile'
import { HUBS, type HubDef } from '../lib/nav'

/** Module tile grid for one tab. Rendered at the bottom of each tab's dashboard page. */
export function HubTiles({ tab }: { tab: HubDef['tab'] }) {
  const hub = HUBS[tab]
  return (
    <section aria-label="Modules">
      <SectionHeader icon="grid_view" eyebrow={hub.headline} title="Explore" />
      <p className="-mt-2 mb-4 font-body-md text-body-md text-on-surface-variant">{hub.description}</p>
      <TileGrid>
        {hub.modules.map((m) => (
          <Tile key={m.slug} to={`/${tab}/${m.slug}`} icon={m.icon} title={m.title} subtitle={m.subtitle} accent={m.accent} />
        ))}
      </TileGrid>
    </section>
  )
}
