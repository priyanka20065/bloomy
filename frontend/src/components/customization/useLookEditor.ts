/** Optimistic bunny look editing for the Customization_Screen (Requirements 9.6, 9.7, 9.8). */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useProfile } from '../../lib/auth'
import { CATEGORY_KEY, isSelectable, resolveLook, type BunnyLook, type CatalogItem, type ItemCategory } from '../../lib/bunny/catalog'
import { useToast } from '../ui/Toast'

export const LOOK_SAVE_ERROR = "Couldn't save your bunny's look. Please try again."

export type SelectResult = 'locked' | 'ok'

export interface LookEditor {
  /** Saved look with any unsaved (optimistic) selections on top. */
  look: BunnyLook
  /** `'locked'` leaves everything unchanged and sends no request (9.6). */
  select: (item: CatalogItem) => SelectResult
  /** True while the latest selection for this category is waiting for the server. */
  isSaving: (category: ItemCategory) => boolean
  unlocked: readonly string[]
}

const EMPTY: readonly string[] = []

function omit(l: Partial<BunnyLook>, c: ItemCategory): Partial<BunnyLook> {
  if (!(c in l)) return l
  const next = { ...l }
  delete next[c]
  return next
}

export function useLookEditor(): LookEditor {
  const { profile, patchProfile } = useProfile()
  const toast = useToast()
  const unlocked = profile.bunnyUnlocked ?? EMPTY
  // Derived from the profile every render, so outside changes (unlocks, other tabs) show for categories without an override.
  const saved = useMemo(() => resolveLook(profile), [profile])
  // An override exists exactly while the latest request for its category is in flight.
  const [local, setLocal] = useState<Partial<BunnyLook>>({})
  const seq = useRef<Record<ItemCategory, number>>({ outfit: 0, bow: 0, hat: 0, accessory: 0, background: 0 })
  const chain = useRef<Promise<void>>(Promise.resolve())
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const select = useCallback(
    (item: CatalogItem): SelectResult => {
      if (!isSelectable(item, unlocked)) return 'locked' // 9.6
      const c = item.category
      const n = ++seq.current[c]
      setLocal((l) => ({ ...l, [c]: item.value })) // synchronous state update: the preview re-renders well within 100 ms (9.7)
      const settle = (failed: boolean) => {
        // Only the latest request for a category may touch its override; older results are superseded.
        if (!mounted.current || seq.current[c] !== n) return
        setLocal((l) => omit(l, c)) // success: the profile now holds it; failure: back to the last saved value (9.8)
        if (failed) toast.show(LOOK_SAVE_ERROR, 'error')
      }
      chain.current = chain.current.then(() =>
        patchProfile({ [CATEGORY_KEY[c]]: item.value }).then(
          () => settle(false),
          () => settle(true),
        ),
      )
      return 'ok'
    },
    [unlocked, patchProfile, toast],
  )

  const isSaving = useCallback((c: ItemCategory) => c in local, [local])
  const look = useMemo(() => ({ ...saved, ...local }), [saved, local])
  return { look, select, isSaving, unlocked }
}
