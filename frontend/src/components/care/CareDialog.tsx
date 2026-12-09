import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { cn } from '../../lib/cn'
import { Icon } from '../ui'

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not(:disabled)',
  'input:not(:disabled):not([type="hidden"])',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  'iframe',
  'object',
  'embed',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

const INITIAL_FIELD_SELECTOR = [
  'input:not(:disabled):not([type="hidden"])',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  '[contenteditable="true"]',
].join(',')

const INITIAL_FOCUS_SELECTOR = '[data-care-dialog-initial-focus]'

function isAvailable(element: HTMLElement, dialog: HTMLElement): boolean {
  return (
    element.isConnected &&
    dialog.contains(element) &&
    !element.matches(':disabled') &&
    element.getAttribute('aria-disabled') !== 'true' &&
    element.closest('[hidden], [inert], [aria-hidden="true"]') === null
  )
}

function focusableElements(dialog: HTMLElement): HTMLElement[] {
  return Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) => isAvailable(element, dialog) && element.tabIndex >= 0,
  )
}

/** A structural ref type that accepts refs to inputs, buttons, headings, and other HTMLElements. */
type InitialFocusRef = { readonly current: HTMLElement | null }

export interface CareDialogProps {
  /** Visible accessible name for the dialog. */
  title: ReactNode
  /** Visible instructions linked to the dialog through aria-describedby. */
  description?: ReactNode
  children: ReactNode
  /** Called only by safe built-in dismissal paths. */
  onClose: () => void
  /** Prevents the close control and Escape from dismissing an in-flight operation. */
  pending?: boolean
  /** Dialog-level error linked through aria-describedby and exposed as an alert. */
  error?: ReactNode
  /** Save, upload, or other non-focus-moving outcome announced politely. */
  status?: ReactNode
  /** Footer controls. Buttons and links in this slot receive a minimum 44 px target. */
  actions?: ReactNode
  /** Preferred initial focus. Otherwise a marked/first field, then the heading, is focused. */
  initialFocusRef?: InitialFocusRef
  /** Use alertdialog only when the content requires immediate acknowledgement. */
  dialogRole?: 'dialog' | 'alertdialog'
  showCloseButton?: boolean
  closeLabel?: string
  className?: string
  contentClassName?: string
}

/**
 * Accessible Phase 8 dialog shell for forms, confirmations, and previews.
 *
 * A consumer can mark a focus target with `data-care-dialog-initial-focus` when a ref is
 * inconvenient. The shell deliberately does not close on backdrop clicks, so pointer slips
 * cannot discard work.
 */
export function CareDialog({
  title,
  description,
  children,
  onClose,
  pending = false,
  error,
  status,
  actions,
  initialFocusRef,
  dialogRole = 'dialog',
  showCloseButton = true,
  closeLabel = 'Close dialog',
  className,
  contentClassName,
}: CareDialogProps) {
  const uid = useId()
  const titleId = `${uid}-title`
  const descriptionId = `${uid}-description`
  const errorId = `${uid}-error`
  const statusId = `${uid}-status`
  const dialogRef = useRef<HTMLDivElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const openerRef = useRef<HTMLElement | null>(
    typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null,
  )

  const hasDescription = description !== null && description !== undefined
  const hasError = error !== null && error !== undefined
  const describedBy = [hasDescription ? descriptionId : null, hasError ? errorId : null]
    .filter((id): id is string => id !== null)
    .join(' ')

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    const focus = (element: HTMLElement | null | undefined): boolean => {
      if (!element || !isAvailable(element, dialog)) return false
      element.focus({ preventScroll: true })
      return document.activeElement === element
    }

    const markedTarget = dialog.querySelector<HTMLElement>(INITIAL_FOCUS_SELECTOR)
    const firstField = dialog.querySelector<HTMLElement>(INITIAL_FIELD_SELECTOR)
    if (
      !focus(initialFocusRef?.current) &&
      !focus(markedTarget) &&
      !focus(firstField)
    ) {
      focus(headingRef.current)
    }

    const opener = openerRef.current
    return () => {
      if (opener?.isConnected) opener.focus({ preventScroll: true })
    }
    // Initial focus and opener capture intentionally run once for this mounted dialog.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) return

    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      if (!pending) onClose()
      return
    }

    if (event.key !== 'Tab') return
    const dialog = dialogRef.current
    if (!dialog) return

    const focusable = focusableElements(dialog)
    if (focusable.length === 0) {
      event.preventDefault()
      headingRef.current?.focus({ preventScroll: true })
      return
    }

    const activeIndex = focusable.indexOf(document.activeElement as HTMLElement)
    const next = event.shiftKey
      ? activeIndex <= 0
        ? focusable[focusable.length - 1]
        : null
      : activeIndex === -1 || activeIndex === focusable.length - 1
        ? focusable[0]
        : null

    if (next) {
      event.preventDefault()
      next.focus({ preventScroll: true })
    }
  }

  const requestClose = () => {
    if (!pending) onClose()
  }

  return (
    <div
      className="fixed inset-0 z-[58] flex items-end justify-center bg-on-surface/40 transition-colors duration-200 motion-reduce:transition-none sm:items-center sm:p-4"
      onKeyDown={handleKeyDown}
    >
      <div
        ref={dialogRef}
        role={dialogRole}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={describedBy || undefined}
        aria-busy={pending || undefined}
        className={cn(
          'flex h-full max-h-[100dvh] w-full min-w-0 flex-col overflow-hidden bg-surface-container-lowest shadow-glow-lg transition-[opacity,transform] duration-200 focus:outline-none motion-reduce:transform-none motion-reduce:transition-none sm:h-auto sm:max-h-[calc(100dvh-2rem)] sm:max-w-xl sm:rounded-3xl',
          className,
        )}
      >
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-hairline px-5 py-4">
          <div className="min-w-0">
            <h2
              ref={headingRef}
              id={titleId}
              tabIndex={-1}
              className="font-headline-md text-headline-md text-on-surface focus:outline-none"
            >
              {title}
            </h2>
            {hasDescription && (
              <div
                id={descriptionId}
                className="mt-1 font-body-md text-body-md text-on-surface-variant"
              >
                {description}
              </div>
            )}
          </div>
          {showCloseButton && (
            <button
              type="button"
              aria-label={closeLabel}
              disabled={pending}
              onClick={requestClose}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-on-surface-variant transition-colors hover:bg-surface-container-low focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:transform-none motion-reduce:transition-none"
            >
              <Icon name="close" className="text-[22px]" />
            </button>
          )}
        </header>

        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-5 py-4">
          {hasError && (
            <div
              id={errorId}
              role="alert"
              className="mb-3 rounded-2xl bg-error-container px-4 py-3 font-body-sm text-body-sm text-on-error-container"
            >
              {error}
            </div>
          )}
          <div className={cn('min-w-0', contentClassName)}>{children}</div>
          <div
            id={statusId}
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className={cn(
              status === null || status === undefined
                ? 'sr-only'
                : 'mt-3 font-body-sm text-body-sm text-on-surface-variant',
            )}
          >
            {status}
          </div>
        </div>

        {actions !== null && actions !== undefined && (
          <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-hairline px-5 py-4 [&_a]:min-h-11 [&_a]:min-w-11 [&_button]:min-h-11 [&_button]:min-w-11 motion-reduce:[&_a]:transition-none motion-reduce:[&_button]:transform-none motion-reduce:[&_button]:transition-none">
            {actions}
          </footer>
        )}
      </div>
    </div>
  )
}
