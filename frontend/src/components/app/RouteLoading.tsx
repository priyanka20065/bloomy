export const ROUTE_LOADING_LABEL = 'Loading this page'

/**
 * Suspense fallback for lazy routes. Fills the main region (no layout jump),
 * works from 320 px, and only animates when motion is allowed.
 */
export function RouteLoading() {
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="route-loading"
      className="flex min-h-[60vh] w-full min-w-0 flex-col items-center justify-center gap-space-md p-space-md"
    >
      <span
        aria-hidden="true"
        className="flex items-center gap-2"
      >
        <span className="h-3 w-3 rounded-full bg-primary motion-safe:animate-pulse" />
        <span className="h-3 w-3 rounded-full bg-primary-container motion-safe:animate-pulse" />
        <span className="h-3 w-3 rounded-full bg-primary motion-safe:animate-pulse" />
      </span>
      <p className="max-w-full break-words text-center font-body-md text-body-md text-on-surface-variant">
        {ROUTE_LOADING_LABEL}…
      </p>
    </div>
  )
}

export default RouteLoading
