import type { MondoApi } from './api/mondoApi'

declare global {
  interface Window {
    mondo: MondoApi
  }
}

export {}
