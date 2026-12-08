import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { ChatContext } from '@shared/types'
import { api } from '../../lib/api'
import { cn } from '../../lib/cn'
import { notifyError } from '../../lib/toast'
import { toUploads } from '../../lib/images'
import { AttachButton, AttachmentTray, useImageAttachments } from './Attachments'
import { ThreadList, useChatThread } from './Thread'

const BUILD_PROMPT =
  'Lis les ressources du projet et propose-moi un graphe des notions à apprendre pour atteindre l’objectif, en tenant compte de ce que je sais déjà.'

/** Tailles du texte du chat (facteur appliqué aux polices), mémorisée entre les sessions. */
const SCALES = [0.9, 1, 1.1, 1.2, 1.35, 1.5, 1.7, 1.9]
const SCALE_KEY = 'amauta:chatScale'

export type ChatZoom = ReturnType<typeof useChatScale>

/** Taille du texte, commune au fil principal et à l'aparté. */
export function useChatScale() {
  const [scale, setScale] = useState(() => {
    const saved = Number(localStorage.getItem(SCALE_KEY))
    return SCALES.includes(saved) ? saved : 1
  })
  const step = (dir: 1 | -1) => {
    const i = SCALES.indexOf(scale) + dir
    if (i < 0 || i >= SCALES.length) return
    setScale(SCALES[i])
    localStorage.setItem(SCALE_KEY, String(SCALES[i]))
  }
  return { scale, smaller: () => step(-1), bigger: () => step(1), min: scale === SCALES[0], max: scale === SCALES.at(-1) }
}

interface Props {
  slug: string
  resourceCount: number
  expanded: boolean
  onToggleExpanded: () => void
  zoom: ChatZoom
  asideOpen: boolean
  /** Ouvre l'aparté (avec le passage sélectionné dans le chat, s'il y en a un). */
  onAside: () => void
}

export function ChatPanel({ slug, resourceCount, expanded, onToggleExpanded, zoom, asideOpen, onAside }: Props) {
  const { state, activity } = useChatThread(slug, 'main')
  const [input, setInput] = useState('')
  const attach = useImageAttachments('main')

  const send = async (text: string) => {
    const trimmed = text.trim()
    if ((!trimmed && !attach.images.length) || state.busy || attach.preparing) return
    setInput('')
    try {
      await api.chatSend(slug, trimmed, 'main', await toUploads(attach.images))
      attach.clear()
    } catch (err) {
      notifyError(err)
      setInput(text)
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void send(input)
    }
  }

  return (
    <aside className={cn('chat-panel', expanded && 'is-expanded')}>
      <header className="chat-head">
        <div>
          <h2 className="chat-title">Le prof</h2>
          <p className="chat-sub">Construit le graphe avec toi</p>
        </div>
        <div className="flex items-center gap-2">
          <ContextGauge slug={slug} context={state.context} busy={state.busy} />
          <div className="chat-zoom" role="group" aria-label="Taille du texte">
            <button onClick={zoom.smaller} disabled={zoom.min} title="Texte plus petit">
              A−
            </button>
            <button className="big" onClick={zoom.bigger} disabled={zoom.max} title="Texte plus grand">
              A+
            </button>
          </div>
          {state.busy && (
            <button className="btn-ghost btn-sm" onClick={() => api.chatStop(slug).catch(notifyError)}>
              Arrêter
            </button>
          )}
          <button
            className={cn('btn-ghost btn-sm', asideOpen && 'is-on')}
            title="Poser une question à part, sans interrompre ce fil (⌘K). Sélectionne d’abord un passage pour le citer."
            onClick={onAside}
          >
            Aparté
          </button>
          <button
            className="btn-ghost btn-sm"
            title={expanded ? 'Revenir au graphe' : 'Afficher le chat en grand (masque le graphe)'}
            onClick={onToggleExpanded}
          >
            {expanded ? '⤡ Graphe' : '⤢ Agrandir'}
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
              Dépose tes ressources (PDF, Markdown, texte) sur la fenêtre, puis demande au prof de construire le graphe.
              Il lira les documents, consultera ta mémoire cerveau et proposera les notions et leurs dépendances.
            </p>
            <button className="suggestion" disabled={!resourceCount} onClick={() => void send(BUILD_PROMPT)}>
              Propose-moi un graphe à partir des ressources
            </button>
            {!resourceCount && <p className="chat-hint">Ajoute d’abord au moins une ressource.</p>}
          </div>
        }
      />

      <form
        className="chat-input chat-composer"
        onSubmit={(e) => {
          e.preventDefault()
          void send(input)
        }}
      >
        <AttachmentTray images={attach.images} preparing={attach.preparing} onRemove={attach.remove} />
        <div className="composer-row">
          <AttachButton onFiles={(files) => void attach.add(files)} />
          <textarea
            value={input}
            rows={Math.min(8, Math.max(2, input.split('\n').length))}
            placeholder={state.busy ? 'Le prof répond…' : 'Écris au prof, ou colle la photo de ta copie (⌘V)'}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={attach.onPaste}
          />
          <button
            type="submit"
            className="btn-primary"
            disabled={state.busy || attach.preparing || (!input.trim() && !attach.images.length)}
          >
            Envoyer
          </button>
        </div>
      </form>
    </aside>
  )
}

const fmtK = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n % 1_000_000 ? 1 : 0)} M` : `${Math.round(n / 1000)} k`)

/**
 * Taille de la conversation vue par Claude, et les deux façons de l'alléger :
 * la résumer (le prof garde l'essentiel) ou repartir de zéro (le graphe et
 * l'avancement, stockés dans les fichiers du projet, ne sont pas perdus).
 */
function ContextGauge({ slug, context, busy }: { slug: string; context: ChatContext | null; busy: boolean }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [open])

  const limit = context ? (context.threshold ?? context.window) : null
  const ratio = context && limit ? Math.min(1, context.tokens / limit) : 0
  const level = ratio >= 0.8 ? 'high' : ratio >= 0.5 ? 'mid' : 'low'
  const act = (fn: () => Promise<void>) => () => {
    setOpen(false)
    fn().catch(notifyError)
  }

  return (
    <div className="relative" ref={ref}>
      <button
        className={cn('ctx-chip', `ctx-${level}`)}
        title="Taille de la conversation vue par le prof"
        onClick={() => setOpen(!open)}
      >
        <span className="ctx-bar">
          <span style={{ width: `${Math.max(3, ratio * 100)}%` }} />
        </span>
        {context ? `${Math.round(ratio * 100)} %` : '—'}
      </button>
      {open && (
        <div className="popover ctx-pop">
          <p className="ctx-title">Mémoire de la conversation</p>
          {context ? (
            <p>
              <strong>{fmtK(context.tokens)}</strong> tokens sur {fmtK(limit!)}. Au-delà, la conversation est résumée
              automatiquement{context.window > limit! ? ` (fenêtre ${fmtK(context.window)})` : ''}.
            </p>
          ) : (
            <p>Pas encore mesurée : elle s’affichera après la prochaine réponse du prof.</p>
          )}
          <p className="ctx-note">
            Le graphe, les cases « acquis » et ton cerveau sont dans des fichiers : les alléger ne perd rien de ce côté-là.
          </p>
          <button className="btn-ghost btn-sm w-full" disabled={busy || !context} onClick={act(() => api.chatCompact(slug))}>
            Résumer la conversation
          </button>
          <span className="ctx-help">Le prof garde un résumé des échanges et continue.</span>
          <button className="btn-ghost btn-sm w-full" disabled={busy} onClick={act(() => api.chatNewConversation(slug))}>
            Nouvelle conversation
          </button>
          <span className="ctx-help">Repart de zéro, à partir du graphe et de ton avancement.</span>
        </div>
      )}
    </div>
  )
}
