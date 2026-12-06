/**
 * Customization_Screen at /buddy/character-customization (Requirements 9, 10, 11.8, 11.9, 12.1 to 12.3).
 *
 * Below 1024 px the preview stacks above the item groups; from 1024 px (`lg`) they sit side by side with a
 * sticky preview column. Every column is `min-w-0` and no fixed width exceeds 320 px, so nothing scrolls
 * horizontally from 320 to 1920 px. The page title and back button come from `headerFor` in lib/nav.ts.
 */
import { useState } from 'react'
import { BunnyCharacter, type BunnyLocomotionRequest } from '../components/bunny/BunnyCharacter'
import { AnimationGallery } from '../components/customization/AnimationGallery'
import { ItemGroup } from '../components/customization/ItemGroup'
import { NameForm } from '../components/customization/NameForm'
import { useLookEditor } from '../components/customization/useLookEditor'
import { Card } from '../components/ui/Card'
import { useProfile } from '../lib/auth'
import { CATEGORIES } from '../lib/bunny/catalog'
import { DEFAULT_BUNNY_NAME } from '../lib/profile'

export function CharacterCustomization() {
  const { profile } = useProfile()
  const editor = useLookEditor()
  const [locoRequest, setLocoRequest] = useState<BunnyLocomotionRequest | null>(null)
  const name = profile.bunnyName?.trim() || DEFAULT_BUNNY_NAME

  return (
    <>
      <div className="min-w-0">
        <h2 className="break-words font-display-lg-mobile text-display-lg-mobile text-on-surface lg:text-display-lg">Dress up {name}</h2>
        <p className="mt-1 font-body-lg text-body-lg text-on-surface-variant">
          Pick an outfit, bow, hat, accessory and background, then play an animation to see {name} in action.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-space-lg lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <Card
          aria-label="Preview"
          className="flex min-w-0 flex-col items-center gap-space-md self-start !p-space-lg lg:sticky lg:top-24"
        >
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden rounded-3xl">
            <div className="absolute -right-16 -top-16 h-48 w-48 rounded-full bg-primary-container/30 blur-3xl" />
            <div className="absolute -bottom-16 -left-16 h-48 w-48 rounded-full bg-secondary-container/35 blur-3xl" />
          </div>
          {/* Room above the bunny for its speech bubble. */}
          <div className="relative flex w-full min-w-0 justify-center pt-16">
            <BunnyCharacter look={editor.look} line="bubble" interactive locomotion={locoRequest} className="w-full max-w-[320px]" />
          </div>
          <NameForm className="relative flex w-full max-w-[320px] flex-col gap-space-sm" />
        </Card>
        <div className="flex min-w-0 flex-col gap-space-lg">
          <Card as="div" className="flex min-w-0 flex-col gap-space-lg !p-space-lg">
            {CATEGORIES.map((category) => (
              <ItemGroup key={category} category={category} editor={editor} />
            ))}
          </Card>
          <AnimationGallery onLocomotion={setLocoRequest} />
        </div>
      </div>
    </>
  )
}
