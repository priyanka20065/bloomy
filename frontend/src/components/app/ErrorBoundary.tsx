import { Component, useEffect, useId, useRef, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { cn } from '../../lib/cn'
import { PillButton } from '../ui'

/** Fixed English copy for a caught render error (Requirement 21.3). Contains no error details. */
export const ERROR_FALLBACK_COPY = {
  heading: 'Something went wrong',
  body: "Bloomly couldn't show this screen right now. Nothing you've saved is lost. You can try again or go back Home.",
  tryAgain: 'Try again',
  home: 'Go to Home',
} as const

/** Fixed English copy for a Chunk_Load_Failure (Requirement 21.6). */
export const CHUNK_FALLBACK_COPY = {
  heading: 'A newer version of Bloomly may be available',
  body: 'Part of the app could not be loaded. Reload to get the latest version.',
  reload: 'Reload',
  home: 'Go to Home',
} as const

const CHUNK_MESSAGE =
  /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk .* failed/i

/**
 * True when `err` looks like a Route_Chunk load failure: a webpack-style `ChunkLoadError`, or a
 * dynamic import rejection message from Chrome, Safari, or Firefox. Only reads `name` and
 * `message` for classification; neither is ever rendered.
 */
export function isChunkLoadError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false
  const { name, message } = err as { name?: unknown; message?: unknown }
  if (name === 'ChunkLoadError') return true
  return typeof message === 'string' && CHUNK_MESSAGE.test(message)
}

const FOCUS_RING =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'

const HOME_LINK = cn(
  'inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border-[1.5px] border-primary-container px-space-lg py-space-sm',
  'text-center font-label-lg text-label-lg text-secondary hover:bg-blush motion-safe:transition-colors',
  FOCUS_RING,
)

const ACTION = cn('min-h-11 min-w-11 motion-reduce:transition-none', FOCUS_RING)

type Failure = 'error' | 'chunk'

interface FallbackProps {
  failure: Failure
  /** `app` sits outside App_Layout (page-level `h1`, plain anchor); `route` sits inside it. */
  scope: 'app' | 'route'
  onRetry(): void
  onReload(): void
}

/** The fallback UI. Moves focus to its heading on mount (Requirement 21.7). Shows only fixed copy. */
function ErrorFallback({ failure, scope, onRetry, onReload }: FallbackProps) {
  const headingRef = useRef<HTMLHeadingElement>(null)
  const headingId = useId()

  useEffect(() => {
    headingRef.current?.focus()
  }, [])

  const chunk = failure === 'chunk'
  const heading = chunk ? CHUNK_FALLBACK_COPY.heading : ERROR_FALLBACK_COPY.heading
  const body = chunk ? CHUNK_FALLBACK_COPY.body : ERROR_FALLBACK_COPY.body
  const homeLabel = chunk ? CHUNK_FALLBACK_COPY.home : ERROR_FALLBACK_COPY.home
  // App_Layout's header already renders the page h1, so the route fallback uses h2.
  const Heading = scope === 'app' ? 'h1' : 'h2'

  const card = (
    <section
      aria-labelledby={headingId}
      className="mx-auto flex w-full min-w-0 max-w-md flex-col items-center gap-3 rounded-3xl bg-surface-container-low px-margin py-space-xl text-center"
    >
      <Heading
        id={headingId}
        ref={headingRef}
        tabIndex={-1}
        className={cn('break-words font-headline-md text-headline-md text-on-surface', FOCUS_RING)}
      >
        {heading}
      </Heading>
      <p className="max-w-sm break-words font-body-md text-body-md text-on-surface-variant">{body}</p>
      <div className="flex w-full flex-wrap items-center justify-center gap-3">
        {chunk ? (
          <PillButton variant="dark" className={ACTION} onClick={onReload}>
            {CHUNK_FALLBACK_COPY.reload}
          </PillButton>
        ) : (
          <PillButton variant="dark" className={ACTION} onClick={onRetry}>
            {ERROR_FALLBACK_COPY.tryAgain}
          </PillButton>
        )}
        {scope === 'app' ? (
          // Full navigation: the App_Error_Boundary may sit outside the router.
          <a href="/" className={HOME_LINK}>
            {homeLabel}
          </a>
        ) : (
          <Link to="/" className={HOME_LINK}>
            {homeLabel}
          </Link>
        )}
      </div>
    </section>
  )

  if (scope === 'route') return <div className="w-full min-w-0 py-space-lg">{card}</div>
  return <main className="flex min-h-screen w-full min-w-0 items-center justify-center px-margin py-space-xl">{card}</main>
}

interface BoundaryProps {
  children?: ReactNode
  /** Override for `window.location.reload()`, used by the `Reload` control. */
  onReload?: () => void
}

interface BoundaryState {
  /** Only the failure kind is kept; the error object itself is never stored or rendered. */
  failure: Failure | null
}

function reloadPage() {
  window.location.reload()
}

/**
 * Shared error boundary behavior. Classifies the caught error and drops it: no logging, no
 * storage, no rendering of its message, stack, component stack, or any record content
 * (Requirement 21.4).
 */
abstract class FallbackBoundary<P extends BoundaryProps> extends Component<P, BoundaryState> {
  state: BoundaryState = { failure: null }

  protected abstract readonly scope: FallbackProps['scope']

  static getDerivedStateFromError(error: unknown): BoundaryState {
    return { failure: isChunkLoadError(error) ? 'chunk' : 'error' }
  }

  protected reset = () => {
    this.setState({ failure: null })
  }

  private reload = () => {
    ;(this.props.onReload ?? reloadPage)()
  }

  render() {
    if (this.state.failure === null) return this.props.children ?? null
    return <ErrorFallback failure={this.state.failure} scope={this.scope} onRetry={this.reset} onReload={this.reload} />
  }
}

export type AppErrorBoundaryProps = BoundaryProps

/** App_Error_Boundary: wraps the whole Frontend, possibly outside the router (Requirement 21.1). */
export class AppErrorBoundary extends FallbackBoundary<AppErrorBoundaryProps> {
  protected readonly scope = 'app'
}

export interface RouteErrorBoundaryProps extends BoundaryProps {
  /** Resets a caught error whenever this changes, e.g. `location.pathname` (Requirement 21.5). */
  resetKey: unknown
}

/** Route_Error_Boundary: wraps one route's content inside App_Layout (Requirement 21.2). */
export class RouteErrorBoundary extends FallbackBoundary<RouteErrorBoundaryProps> {
  protected readonly scope = 'route'

  componentDidUpdate(prevProps: RouteErrorBoundaryProps) {
    if (this.state.failure !== null && !Object.is(prevProps.resetKey, this.props.resetKey)) this.reset()
  }
}
