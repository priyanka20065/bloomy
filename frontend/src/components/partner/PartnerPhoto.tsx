import { useState } from 'react'
import { usePartnerFile } from '../../lib/hooks/usePartnerFile'
import { CareDialog } from '../care/CareDialog'

/** A photo in a message: a rounded thumbnail that opens full screen in an accessible dialog. */
export function PartnerPhoto({ id, alt }: { id: string; alt: string }) {
  const file = usePartnerFile(id)
  const [open, setOpen] = useState(false)

  if (file.status === 'loading') {
    return (
      <div role="status" className="flex h-36 w-48 max-w-full items-center justify-center rounded-2xl bg-surface-container-low font-body-sm text-body-sm text-on-surface-variant">
        Loading photo…
      </div>
    )
  }
  if (file.status === 'error') {
    return <p className="rounded-2xl bg-surface-container-low px-3 py-2 font-body-sm text-body-sm text-on-surface-variant">This photo is not available.</p>
  }
  return (
    <>
      <button
        type="button"
        aria-label={`Open photo: ${alt}`}
        onClick={() => setOpen(true)}
        className="block overflow-hidden rounded-2xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        <img src={file.url} alt={alt} className="max-h-56 w-48 max-w-full object-cover" />
      </button>
      {open && (
        <CareDialog title="Photo" closeLabel="Close photo" onClose={() => setOpen(false)} className="sm:max-w-3xl" contentClassName="flex items-center justify-center">
          <img src={file.url} alt={alt} className="max-h-[75dvh] max-w-full rounded-2xl object-contain" />
        </CareDialog>
      )}
    </>
  )
}
