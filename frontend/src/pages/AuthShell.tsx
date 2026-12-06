import type { ReactNode } from 'react'
import { BunnyAvatar } from '../components/ui/BunnyAvatar'

export const TAGLINE = 'Your body. Your journey. Your little companion.'

export function AuthShell({ headline, subtitle, children }: { headline: string; subtitle: string; children: ReactNode }) {
  return (
    <div className="relative min-h-screen overflow-hidden bg-gradient-to-br from-cream to-blush px-margin py-space-xl pb-safe pt-safe lg:flex lg:items-stretch lg:p-0">
      <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-16 h-72 w-72 rounded-full bg-primary-container/40 blur-3xl" />
      <div aria-hidden="true" className="pointer-events-none absolute -left-16 bottom-0 h-64 w-64 rounded-full bg-lavender/70 blur-3xl" />
      <div aria-hidden="true" className="pointer-events-none absolute bottom-1/3 right-1/4 h-48 w-48 rounded-full bg-mist/70 blur-3xl" />

      <section className="relative z-10 mx-auto flex max-w-md flex-col items-center gap-space-md text-center lg:mx-0 lg:max-w-none lg:flex-1 lg:justify-center lg:gap-space-lg lg:px-16">
        <BunnyAvatar size="lg" halo sparkle />
        <h2 className="mt-space-md font-display-lg-mobile text-display-lg-mobile text-on-surface lg:text-display-lg">Bloomly</h2>
        <p className="max-w-xs font-body-lg text-body-lg text-on-surface-variant">{TAGLINE}</p>
      </section>

      <section className="relative z-10 mx-auto mt-space-lg w-full max-w-md lg:mx-0 lg:mt-0 lg:flex lg:max-w-none lg:flex-1 lg:items-center lg:justify-center lg:px-16">
        <div className="w-full rounded-3xl border border-hairline bg-surface-container-lowest/90 p-space-lg shadow-glow-lg backdrop-blur-sm lg:max-w-md lg:p-space-xl">
          <h1 className="font-headline-lg text-headline-lg text-on-surface">{headline}</h1>
          <p className="mb-space-lg mt-1 font-body-md text-body-md text-on-surface-variant">{subtitle}</p>
          {children}
        </div>
      </section>
    </div>
  )
}
