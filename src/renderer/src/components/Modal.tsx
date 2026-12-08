import { useEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from '../lib/cn'

export function Modal({
  title,
  onClose,
  children,
  footer,
  wide,
  className
}: {
  title: ReactNode
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  wide?: boolean
  className?: string
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={cn('modal', wide && 'modal-wide', className)} role="dialog" aria-modal>
        <header className="modal-head">
          <h2>{title}</h2>
          <button className="btn-icon" onClick={onClose} aria-label="Fermer">
            ×
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>
  )
}

/** Saisie d'un texte (titre de section, objectif…), à la place de window.prompt. */
export function PromptDialog({
  title,
  label,
  initial = '',
  multiline,
  confirmLabel = 'Enregistrer',
  onSubmit,
  onClose
}: {
  title: string
  label: string
  initial?: string
  multiline?: boolean
  confirmLabel?: string
  onSubmit: (value: string) => Promise<boolean> | boolean
  onClose: () => void
}) {
  const [value, setValue] = useState(initial)
  const [busy, setBusy] = useState(false)
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null)
  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])

  const submit = async () => {
    if (busy) return
    setBusy(true)
    const ok = await onSubmit(value)
    setBusy(false)
    if (ok) onClose()
  }

  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <button className="btn-ghost" onClick={onClose}>
            Annuler
          </button>
          <button className="btn-primary" disabled={busy} onClick={() => void submit()}>
            {confirmLabel}
          </button>
        </>
      }
    >
      <label className="field">
        <span className="field-label">{label}</span>
        {multiline ? (
          <textarea
            ref={ref}
            rows={4}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void submit()
            }}
          />
        ) : (
          <input
            ref={ref}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void submit()
            }}
          />
        )}
      </label>
    </Modal>
  )
}
