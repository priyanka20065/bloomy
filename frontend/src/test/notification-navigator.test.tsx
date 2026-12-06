// Phase 10 task 13.14: the notification navigator applies only exact Target_Routes
// (Requirements 9.2, 9.4).
import { describe, it, expect } from 'vitest'
import { act, render } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import {
  NAVIGATE_MESSAGE_TYPE,
  NotificationNavigator,
  navigateRouteFrom,
} from '../components/reminders/NotificationNavigator'
import { TARGET_ROUTE } from '../lib/reminders/copy'

const START = '/start'
const ALL_ROUTES = Object.values(TARGET_ROUTE)

function LocationProbe() {
  const location = useLocation()
  return (
    <span data-testid="location">{location.pathname + location.search + location.hash}</span>
  )
}

function setup(container?: EventTarget) {
  const utils = render(
    <MemoryRouter initialEntries={[START]}>
      <div data-testid="navigator-host">
        <NotificationNavigator container={container} />
      </div>
      <LocationProbe />
    </MemoryRouter>,
  )
  const location = () => utils.getByTestId('location').textContent
  return { ...utils, location }
}

function post(target: EventTarget, data: unknown) {
  act(() => {
    target.dispatchEvent(new MessageEvent('message', { data }))
  })
}

const IGNORED: Array<[string, unknown]> = [
  ['unknown route', { type: NAVIGATE_MESSAGE_TYPE, route: '/not-a-route' }],
  ['external URL', { type: NAVIGATE_MESSAGE_TYPE, route: 'https://evil.example/x' }],
  ['protocol-relative URL', { type: NAVIGATE_MESSAGE_TYPE, route: '//evil.example' }],
  ['Target_Route with a query', { type: NAVIGATE_MESSAGE_TYPE, route: `${ALL_ROUTES[0]}?x=1` }],
  ['non-string route', { type: NAVIGATE_MESSAGE_TYPE, route: 42 }],
  ['missing route', { type: NAVIGATE_MESSAGE_TYPE }],
  ['wrong type', { type: 'SKIP_WAITING', route: ALL_ROUTES[0] }],
  ['missing type', { route: ALL_ROUTES[0] }],
  ['null data', null],
  ['undefined data', undefined],
  ['string data', ALL_ROUTES[0]],
  ['number data', 7],
]

describe('navigateRouteFrom', () => {
  it('returns each Target_Route from a valid navigate message', () => {
    expect(ALL_ROUTES.length).toBeGreaterThan(0)
    for (const route of ALL_ROUTES) {
      expect(navigateRouteFrom({ type: NAVIGATE_MESSAGE_TYPE, route })).toBe(route)
    }
  })

  it.each(IGNORED)('returns null for %s', (_label, data) => {
    expect(navigateRouteFrom(data)).toBeNull()
  })
})

describe('NotificationNavigator', () => {
  it.each(ALL_ROUTES)('navigates to the Target_Route %s', (route) => {
    const container = new EventTarget()
    const { location } = setup(container)
    expect(location()).toBe(START)
    post(container, { type: NAVIGATE_MESSAGE_TYPE, route })
    expect(location()).toBe(route)
  })

  it('follows every Target_Route in sequence from one mounted navigator', () => {
    const container = new EventTarget()
    const { location } = setup(container)
    for (const route of ALL_ROUTES) {
      post(container, { type: NAVIGATE_MESSAGE_TYPE, route })
      expect(location()).toBe(route)
    }
  })

  it.each(IGNORED)('ignores a message with %s', (_label, data) => {
    const container = new EventTarget()
    const { location } = setup(container)
    post(container, data)
    expect(location()).toBe(START)
  })

  it('renders no DOM', () => {
    const { getByTestId } = setup(new EventTarget())
    expect(getByTestId('navigator-host')).toBeEmptyDOMElement()
  })

  it('does not throw when a message arrives after the whole tree unmounts', () => {
    const container = new EventTarget()
    const { unmount } = setup(container)
    unmount()
    expect(() => post(container, { type: NAVIGATE_MESSAGE_TYPE, route: ALL_ROUTES[0] })).not.toThrow()
  })

  it('stops navigating after unmount even when the router stays mounted', () => {
    const container = new EventTarget()
    function Host({ show }: { show: boolean }) {
      return (
        <MemoryRouter initialEntries={[START]}>
          {show ? <NotificationNavigator container={container} /> : null}
          <LocationProbe />
        </MemoryRouter>
      )
    }
    const { rerender, getByTestId } = render(<Host show />)
    rerender(<Host show={false} />)
    expect(() => post(container, { type: NAVIGATE_MESSAGE_TYPE, route: ALL_ROUTES[0] })).not.toThrow()
    expect(getByTestId('location').textContent).toBe(START)
  })

  it('mounts without error when there is no container and no navigator.serviceWorker', () => {
    expect('serviceWorker' in navigator).toBe(false)
    const utils = render(
      <MemoryRouter initialEntries={[START]}>
        <NotificationNavigator />
        <LocationProbe />
      </MemoryRouter>,
    )
    expect(utils.getByTestId('location').textContent).toBe(START)
    expect(() => utils.unmount()).not.toThrow()
  })
})
