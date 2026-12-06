import { Link } from 'react-router-dom'
import { BunnyAvatar } from '../components/ui/BunnyAvatar'

export function NotFound() {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-space-md bg-surface px-margin text-center">
      <BunnyAvatar size="lg" halo />
      <h1 className="font-headline-lg text-headline-lg text-on-surface">We could not find that page</h1>
      <p className="font-body-md text-body-md text-on-surface-variant">The path you followed has wandered off the garden trail.</p>
      <Link to="/" className="rounded-full bg-primary-container px-space-xl py-space-md font-label-lg text-label-lg text-on-primary-container shadow-glow-sm">
        Back home
      </Link>
    </div>
  )
}
