import bunny from '../../assets/bunny.webp'
import { cn } from '../../lib/cn'

type Size = 'sm' | 'md' | 'lg'
const SIZES: Record<Size, string> = { sm: 'h-12 w-12 rounded-xl', md: 'h-20 w-20 rounded-2xl', lg: 'h-40 w-40 rounded-3xl' }

interface Props {
  size?: Size
  halo?: boolean
  sparkle?: boolean
  alt?: string
  className?: string
}

export function BunnyAvatar({ size = 'md', halo, sparkle, alt = 'Bloomly bunny companion', className }: Props) {
  return (
    <div className={cn('relative flex-shrink-0', className)}>
      {halo && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -inset-4 rounded-full bg-primary-container/40 blur-2xl"
        />
      )}
      <div className={cn('relative overflow-hidden bg-surface-container shadow-inner', SIZES[size])}>
        <img src={bunny} alt={alt} className="h-full w-full object-cover" />
      </div>
      {sparkle && (
        <span
          aria-hidden="true"
          className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full bg-surface-container-lowest text-[13px] shadow-sm"
        >
          ?
        </span>
      )}
    </div>
  )
}
