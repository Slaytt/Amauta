import { useSyncExternalStore } from 'react'

export interface Toast {
  id: number
  text: string
  tone: 'error' | 'info'
}

let toasts: Toast[] = []
let nextId = 1
const listeners = new Set<() => void>()

function emit() {
  for (const l of listeners) l()
}

export function notify(text: string, tone: Toast['tone'] = 'info'): void {
  const toast = { id: nextId++, text, tone }
  toasts = [...toasts, toast]
  emit()
  setTimeout(() => dismiss(toast.id), tone === 'error' ? 7000 : 3500)
}

export function notifyError(err: unknown): void {
  notify(err instanceof Error ? err.message : String(err), 'error')
}

export function dismiss(id: number): void {
  toasts = toasts.filter((t) => t.id !== id)
  emit()
}

export function useToasts(): Toast[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => toasts
  )
}
