import type { AmautaApi } from '@shared/types'

declare global {
  interface Window {
    amauta: AmautaApi
  }
}

export const api: AmautaApi = window.amauta
