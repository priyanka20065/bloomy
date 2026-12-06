import '@testing-library/jest-dom/vitest'
import { afterEach } from 'vitest'
import { cleanup } from '@testing-library/react'
import { defaultBus } from '../lib/bunny/reactionBus'

afterEach(() => {
  cleanup()
  localStorage.clear()
  defaultBus.reset()
  sessionStorage.clear()
})
