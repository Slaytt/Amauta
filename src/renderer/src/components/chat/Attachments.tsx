import { useEffect, useRef, useState, type ClipboardEvent } from 'react'
import type { ChatThread } from '@shared/types'
import { ATTACH_EVENT, isImageFile, MAX_IMAGES, prepareImage, type AttachDetail, type PendingImage } from '../../lib/images'
import { notify, notifyError } from '../../lib/toast'
import { Modal } from '../Modal'

/**
 * Images en attente d'envoi dans le champ d'un fil : collées (⌘V), déposées
 * ou choisies avec le bouton.
 */
export function useImageAttachments(thread: ChatThread) {
  const [images, setImages] = useState<PendingImage[]>([])
  const [preparing, setPreparing] = useState(0)
  const count = useRef(0)
  count.current = images.length + preparing

  const add = async (files: File[]) => {
    const picked = files.filter(isImageFile)
    if (files.length && !picked.length) return notify('Seules les images (PNG, JPEG…) peuvent être jointes à un message.', 'error')
    const room = MAX_IMAGES - count.current
    if (picked.length > room) notify(`${MAX_IMAGES} images au plus par message.`, 'error')
    const kept = picked.slice(0, Math.max(0, room))
    if (!kept.length) return
    setPreparing((n) => n + kept.length)
    for (const file of kept) {
      try {
        const image = await prepareImage(file)
        setImages((list) => [...list, image])
      } catch (err) {
        notifyError(err)
      } finally {
        setPreparing((n) => n - 1)
      }
    }
  }

  const remove = (id: string) =>
    setImages((list) => {
      const gone = list.find((i) => i.id === id)
      if (gone) URL.revokeObjectURL(gone.url)
      return list.filter((i) => i.id !== id)
    })

  const clear = () =>
    setImages((list) => {
      for (const i of list) URL.revokeObjectURL(i.url)
      return []
    })

  // Images déposées ailleurs sur la fenêtre (voir ProjectScreen).
  useEffect(() => {
    const onAttach = (e: Event) => {
      const { thread: target, files } = (e as CustomEvent<AttachDetail>).detail
      if (target === thread) void add(files)
    }
    window.addEventListener(ATTACH_EVENT, onAttach)
    return () => window.removeEventListener(ATTACH_EVENT, onAttach)
  })

  const onPaste = (e: ClipboardEvent) => {
    const files = [...e.clipboardData.files].filter(isImageFile)
    if (!files.length) return
    e.preventDefault()
    void add(files)
  }

  return { images, preparing: preparing > 0, add, remove, clear, onPaste }
}

/** Aperçus des images en attente, avec de quoi les retirer. */
export function AttachmentTray({
  images,
  preparing,
  onRemove
}: {
  images: PendingImage[]
  preparing: boolean
  onRemove: (id: string) => void
}) {
  if (!images.length && !preparing) return null
  return (
    <div className="attach-tray">
      {images.map((i) => (
        <div key={i.id} className="attach-thumb">
          <img src={i.url} alt={i.name} />
          <button type="button" title="Retirer l’image" aria-label={`Retirer ${i.name}`} onClick={() => onRemove(i.id)}>
            ✕
          </button>
        </div>
      ))}
      {preparing && <div className="attach-thumb is-loading" aria-label="Préparation de l’image" />}
    </div>
  )
}

/** Bouton « joindre une image » (sélecteur de fichiers). */
export function AttachButton({ onFiles, disabled }: { onFiles: (files: File[]) => void; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <button
        type="button"
        className="btn-ghost attach-btn"
        disabled={disabled}
        title="Joindre une image (ou colle-la avec ⌘V, ou dépose-la ici)"
        aria-label="Joindre une image"
        onClick={() => input.current?.click()}
      >
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden>
          <rect x="2.5" y="4" width="15" height="12" rx="2" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="7" cy="8.5" r="1.5" fill="currentColor" />
          <path d="M3.5 14.5l4.5-4 3 2.5 2.5-2 3.5 3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        </svg>
      </button>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        multiple
        hidden
        onChange={(e) => {
          onFiles([...(e.target.files ?? [])])
          e.target.value = ''
        }}
      />
    </>
  )
}

/** Images d'un message envoyé ; un clic les affiche en grand. */
export function MessageImages({ slug, files }: { slug: string; files: string[] }) {
  const [big, setBig] = useState<string | null>(null)
  const url = (f: string) => `amauta-fig://attachment/${slug}/${f}`
  return (
    <div className="msg-images">
      {files.map((f) => (
        <button key={f} type="button" title="Afficher en grand" onClick={() => setBig(f)}>
          <img src={url(f)} alt="Image jointe" loading="lazy" />
        </button>
      ))}
      {big && (
        <Modal title="Image jointe" onClose={() => setBig(null)} className="modal-figure">
          <img className="msg-image-big" src={url(big)} alt="Image jointe" />
        </Modal>
      )}
    </div>
  )
}
