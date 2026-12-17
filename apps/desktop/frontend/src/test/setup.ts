import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'
import queryClient from '@/lib/query-client'
import { initializeWorkspaceStorage } from '@/features/workspaces/storage'

initializeWorkspaceStorage('default')

HTMLElement.prototype.scrollIntoView ??= function () {}
HTMLElement.prototype.hasPointerCapture ??= () => false
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}

afterEach(() => {
  cleanup()
  queryClient.clear()
})
