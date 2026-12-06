interface VaultUnlockedPlaceholderProps {
  onLock: () => void
}

/** Temporary protected shell. Later Vault page tasks replace this without changing gate lifetime. */
export function VaultUnlockedPlaceholder({ onLock }: VaultUnlockedPlaceholderProps) {
  return (
    <section
      aria-labelledby="private-vault-unlocked-title"
      className="flex min-w-0 flex-col gap-space-md rounded-3xl bg-surface-container-lowest p-4 shadow-glow sm:flex-row sm:items-center sm:justify-between sm:p-6"
    >
      <div className="min-w-0">
        <h2
          id="private-vault-unlocked-title"
          className="break-words font-display-lg-mobile text-display-lg-mobile text-on-surface lg:text-display-lg"
        >
          Private Vault
        </h2>
        <p
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="mt-1 font-body-lg text-body-lg text-on-surface-variant"
        >
          Vault unlocked.
        </p>
      </div>
      <button
        type="button"
        onClick={onLock}
        className="inline-flex min-h-11 w-full shrink-0 items-center justify-center rounded-full border-[1.5px] border-primary-container px-space-lg py-space-sm font-label-lg text-label-lg text-secondary transition-colors hover:bg-blush focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary motion-reduce:transition-none sm:w-auto"
      >
        Lock
      </button>
    </section>
  )
}
