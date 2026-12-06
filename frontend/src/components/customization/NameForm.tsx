/** Bunny name field for the Customization_Screen (Requirements 9.9, 9.10, 9.11, 11.8). */
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useProfile } from '../../lib/auth'
import { validateBunnyName } from '../../lib/bunny/name'
import { DEFAULT_BUNNY_NAME } from '../../lib/profile'
import { PillButton } from '../ui/PillButton'
import { TextInput } from '../ui/TextInput'
import { useToast } from '../ui/Toast'

export const NAME_SAVED = 'Name saved'
export const NAME_SAVE_ERROR = "Couldn't save the name. Please try again."

export function NameForm({ className }: { className?: string }) {
  const { profile, patchProfile } = useProfile()
  const toast = useToast()
  const stored = profile.bunnyName ?? DEFAULT_BUNNY_NAME
  const [value, setValue] = useState(stored)
  const [error, setError] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)
  // True once the user types; until then the field follows the stored name (e.g. a change from another tab).
  const [dirty, setDirty] = useState(false)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  useEffect(() => {
    if (!dirty) setValue(stored)
  }, [stored, dirty])

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const r = validateBunnyName(value)
    if (!r.ok) {
      setError(r.error) // 9.11: inline error, no request, stored name untouched
      return
    }
    setError(undefined)
    setBusy(true)
    try {
      await patchProfile({ bunnyName: r.name }) // 9.10: the trimmed name
      if (!mounted.current) return
      setValue(r.name)
      setDirty(false)
      toast.show(NAME_SAVED)
    } catch {
      if (mounted.current) toast.show(NAME_SAVE_ERROR, 'error') // the profile still holds the previous name
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  return (
    <form noValidate onSubmit={onSubmit} className={className ?? 'flex w-full max-w-[320px] flex-col gap-space-sm'}>
      <TextInput
        label="Bunny name"
        name="bunnyName"
        autoComplete="off"
        value={value}
        error={error}
        onChange={(ev) => {
          setValue(ev.target.value)
          setDirty(true)
          if (error) setError(undefined)
        }}
      />
      <PillButton type="submit" variant="dark" disabled={busy} aria-busy={busy || undefined} className="self-start">
        {busy ? 'Saving…' : 'Save name'}
      </PillButton>
    </form>
  )
}
