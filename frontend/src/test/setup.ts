import '@testing-library/jest-dom/vitest'
import { afterEach } from 'vitest'
import { cleanup, configure } from '@testing-library/react'
import { defaultBus } from '../lib/bunny/reactionBus'

// Pages are lazy-loaded, so a full suite on a busy machine can take more than the default 1 s to show the
// first heading. A longer wait for findBy/waitFor changes nothing that a test asserts, only how long it waits.
configure({ asyncUtilTimeout: 5000 })

afterEach(() => {
  cleanup()
  localStorage.clear()
  defaultBus.reset()
  sessionStorage.clear()
})
