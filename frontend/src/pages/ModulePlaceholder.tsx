import { useParams } from 'react-router-dom'
import { BunnyAvatar } from '../components/ui/BunnyAvatar'
import { EmptyState } from '../components/ui/States'
import { findModule } from '../lib/nav'
import { NotFound } from './NotFound'

export function ModulePlaceholder() {
  const { tab = '', slug = '' } = useParams()
  const mod = findModule(tab, slug)
  if (!mod) return <NotFound />
  return (
    <div className="flex flex-col items-center gap-space-lg py-space-md">
      <BunnyAvatar size="lg" halo />
      <div className="text-center">
        <h2 className="font-headline-lg text-headline-lg text-on-surface">{mod.title}</h2>
        <p className="font-body-md text-body-md text-on-surface-variant">{mod.subtitle}</p>
      </div>
      <div className="w-full max-w-lg">
        <EmptyState
          bunny={false}
          title="This space is blooming soon"
          description={`${mod.title} arrives in Phase ${mod.phase} of Bloomly.`}
        />
      </div>
    </div>
  )
}
