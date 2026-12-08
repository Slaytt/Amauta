import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { api } from '../../lib/api'
import { cn } from '../../lib/cn'
import { toUploads } from '../../lib/images'
import { quoteMarkdown } from '../../lib/selection'
import { notifyError } from '../../lib/toast'
import { InlineMarkdown } from '../Markdown'
import { AttachButton, AttachmentTray, useImageAttachments } from './Attachments'
import { ThreadList, useChatThread } from './Thread'

/** Question envoyée quand on cite un passage sans rien écrire. */
const DEFAULT_QUESTION = 'Tu peux m’expliquer ce passage ?'

interface Props {
  slug: string
  open: boolean
  /** Passage du chat cité dans la prochaine question. */
  quote: string | null
  onQuoteChange: (quote: string | null) => void
  /** Change à chaque ouverture demandée : donne le focus au champ. */
  focusToken: number
  onClose: () => void
}

/**
 * L'aparté : un fil à côté pour une question rapide. Le prof y voit toute la
 * conversation principale, mais rien de ce qui s'y dit n'y revient. Toujours
 * monté (caché quand il est fermé) pour suivre une réponse en cours.
 */
export function AsidePanel({ slug, open, quote, onQuoteChange, focusToken, onClose }: Props) {
  const { state, activity, clear } = useChatThread(slug, 'aside')
  const [input, setInput] = useState('')
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const attach = useImageAttachments('aside')

  useEffect(() => {
    if (open) inputRef.current?.focus()
  }, [open, focusToken])

  const send = async () => {
    const question = input.trim() || (quote ? DEFAULT_QUESTION : '')
    if ((!question && !attach.images.length) || state.busy || attach.preparing) return
    const text = quote ? `${quoteMarkdown(quote)}\n\n${question}` : question
    setInput('')
    onQuoteChange(null)
    try {
      await api.chatSend(slug, text, 'aside', await toUploads(attach.images))
      attach.clear()
    } catch (err) {
      notifyError(err)
      setInput(input)
      onQuoteChange(quote)
    }
  }

  const reset = async () => {
    try {
      await api.asideReset(slug)
      clear()
      inputRef.current?.focus()
    } catch (err) {
      notifyError(err)
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void send()
    } else if (e.key === 'Escape' && !input) {
      e.preventDefault()
      onClose()
    }
  }

  return (
    <aside className={cn('chat-panel aside-panel', !open && 'is-closed')} aria-label="Aparté">
      <header className="chat-head">
        <div>
          <h2 className="chat-title">Aparté</h2>
          <p className="chat-sub">Question à part, hors du fil principal</p>
        </div>
        <div className="flex items-center gap-2">
          {state.busy && (
            <button className="btn-ghost btn-sm" onClick={() => api.chatStop(slug, 'aside').catch(notifyError)}>
              Arrêter
            </button>
          )}
          <button
            className="btn-ghost btn-sm"
            disabled={state.busy || !state.items.length}
            title="Effacer cet aparté : la prochaine question repartira du fil principal tel qu’il est"
            onClick={() => void reset()}
          >
            Effacer
          </button>
          <button className="btn-ghost btn-sm" title="Fermer l’aparté (Échap)" aria-label="Fermer l’aparté" onClick={onClose}>
            ✕
          </button>
        </div>
      </header>

      <ThreadList
        slug={slug}
        state={state}
        activity={activity}
        empty={
          <div className="chat-empty">
            <p>
              Une question sur le message en cours (une notation, un mot, une étape) sans interrompre le fil principal : le
              prof voit toute la conversation, mais rien de cet aparté n’y revient. Le graphe n’y est pas modifié.
            </p>
            <p className="chat-hint">
              Astuce : sélectionne un passage d’un message, puis « Demander en aparté » ou ⌘K, pour le citer.
            </p>
          </div>
        }
      />

      <form
        className="chat-input aside-input"
        onSubmit={(e) => {
          e.preventDefault()
          void send()
        }}
      >
        <AttachmentTray images={attach.images} preparing={attach.preparing} onRemove={attach.remove} />
        {quote && (
          <div className="aside-quote">
            <span className="aside-quote-text">
              <InlineMarkdown text={quote.replace(/\n+/g, ' ')} />
            </span>
            <button type="button" title="Ne pas citer ce passage" aria-label="Retirer la citation" onClick={() => onQuoteChange(null)}>
              ✕
            </button>
          </div>
        )}
        <div className="aside-input-row">
          <AttachButton onFiles={(files) => void attach.add(files)} />
          <textarea
            ref={inputRef}
            value={input}
            rows={Math.min(6, Math.max(2, input.split('\n').length))}
            placeholder={
              state.busy ? 'Le prof répond…' : quote ? 'Ta question sur ce passage (ou Entrée)' : 'Ta question (« que veut dire cette notation ? »)'
            }
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={attach.onPaste}
          />
          <button
            type="submit"
            className="btn-primary"
            disabled={state.busy || attach.preparing || (!input.trim() && !quote && !attach.images.length)}
          >
            Demander
          </button>
        </div>
      </form>
    </aside>
  )
}
