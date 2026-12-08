import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { ChatItem, ChatState, ChatThread } from '@shared/types'
import { api } from '../../lib/api'
import { cn } from '../../lib/cn'
import { notifyError } from '../../lib/toast'
import { InlineMarkdown, Markdown } from '../Markdown'
import { Modal } from '../Modal'
import { MessageImages } from './Attachments'

export type ToolItem = Extract<ChatItem, { kind: 'tool' }>
type FigureItem = Extract<ChatItem, { kind: 'figure' }>
type Block =
  | { kind: 'item'; item: Exclude<ChatItem, ToolItem | FigureItem> }
  | { kind: 'figure'; item: FigureItem }
  | { kind: 'tools'; id: string; items: ToolItem[] }

export const isFigureTool = (t: ToolItem) => t.name.endsWith('__show_figure')

function toBlocks(items: ChatItem[]): Block[] {
  const blocks: Block[] = []
  for (const item of items) {
    const last = blocks.at(-1)
    if (item.kind === 'figure') blocks.push({ kind: 'figure', item })
    else if (item.kind === 'tool') {
      // Une figure affichée remplace la ligne de son appel d'outil.
      if (isFigureTool(item) && item.status === 'ok') continue
      if (last?.kind === 'tools') last.items.push(item)
      else blocks.push({ kind: 'tools', id: item.id, items: [item] })
    } else blocks.push({ kind: 'item', item })
  }
  return blocks
}

/** Secondes écoulées depuis le début de la réponse en cours (null si inactif). */
function useElapsed(busy: boolean): number | null {
  const [start, setStart] = useState<number | null>(null)
  const [, tick] = useState(0)
  useEffect(() => {
    if (!busy) {
      setStart(null)
      return
    }
    setStart(Date.now())
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [busy])
  return start === null ? null : Math.floor((Date.now() - start) / 1000)
}

const EMPTY: ChatState = { items: [], busy: false, draft: '', context: null }

/** État d'un fil de conversation, tenu à jour par les événements du processus principal. */
export function useChatThread(slug: string, thread: ChatThread) {
  const [state, setState] = useState<ChatState>(EMPTY)
  const [activity, setActivity] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    setState(EMPTY)
    setActivity(null)
    api
      .chatState(slug, thread)
      .then((s) => alive && setState(s))
      .catch(notifyError)
    const off = api.onChatEvent((e) => {
      if (e.slug !== slug || e.thread !== thread) return
      if (e.type === 'activity') {
        setActivity(e.text)
        return
      }
      setState((s) => {
        switch (e.type) {
          case 'upsert': {
            const i = s.items.findIndex((x) => x.id === e.item.id)
            const items = i >= 0 ? s.items.map((x, j) => (j === i ? e.item : x)) : [...s.items, e.item]
            return { ...s, items }
          }
          case 'draft':
            return { ...s, draft: e.text }
          case 'status':
            return { ...s, busy: e.busy }
          case 'context':
            return { ...s, context: e.context }
        }
      })
    })
    return () => {
      alive = false
      off()
    }
  }, [slug, thread])
  const clear = () => setState((s) => ({ ...EMPTY, busy: s.busy }))
  return { state, activity, clear }
}

/** Messages d'un fil, collés en bas tant que l'utilisateur ne remonte pas. */
export function ThreadList({
  slug,
  state,
  activity,
  empty
}: {
  slug: string
  state: ChatState
  activity: string | null
  /** Affiché quand le fil est vide. */
  empty?: ReactNode
}) {
  const listRef = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)
  const blocks = useMemo(() => toBlocks(state.items), [state.items])

  useLayoutEffect(() => {
    const el = listRef.current
    // Un message qu'on vient d'envoyer ramène toujours en bas.
    if (state.items.at(-1)?.kind === 'user') stickToBottom.current = true
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight
  }, [state])
  useEffect(() => {
    stickToBottom.current = true
  }, [slug])

  const elapsed = useElapsed(state.busy)
  // Indicateur d'attente : tant que le prof travaille sans écrire de texte
  // (réflexion, lecture des ressources, appels d'outils).
  const waiting = state.busy && !state.draft
  const running = state.items.filter((i): i is ToolItem => i.kind === 'tool' && i.status === 'running')
  const waitingLabel =
    activity ??
    (running.some(isFigureTool)
      ? 'Le prof dessine une figure'
      : running.length
        ? 'Le prof travaille sur le graphe'
        : 'Le prof réfléchit')

  return (
    <div
      className="chat-list"
      ref={listRef}
      onScroll={(e) => {
        const el = e.currentTarget
        stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60
      }}
    >
      {!state.items.length && !state.busy && empty}

      {blocks.map((b) =>
        b.kind === 'tools' ? (
          <ToolGroup key={b.id} items={b.items} />
        ) : b.kind === 'figure' ? (
          <Figure key={b.item.id} slug={slug} item={b.item} />
        ) : (
          <Message key={b.item.id} slug={slug} item={b.item} />
        )
      )}

      {state.draft && (
        <div className="msg msg-assistant is-streaming">
          <Markdown text={state.draft} />
        </div>
      )}
      {waiting && (
        <div className="waiting" role="status" aria-live="polite">
          <span className="waiting-dots" aria-hidden>
            <span />
            <span />
            <span />
          </span>
          <span>{waitingLabel}</span>
          {elapsed !== null && elapsed >= 3 && <span className="waiting-time">{elapsed} s</span>}
        </div>
      )}
    </div>
  )
}

/** Hauteur annoncée par le document d'une figure (script injecté par figures.ts). */
function useFrameHeight(initial: number) {
  const ref = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(initial)
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (!ref.current || e.source !== ref.current.contentWindow) return
      const data = e.data as { type?: unknown; height?: unknown } | null
      if (data?.type === 'amauta-figure-size' && typeof data.height === 'number' && Number.isFinite(data.height))
        setHeight(Math.max(60, Math.ceil(data.height)))
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])
  return { ref, height }
}

function FigureFrame({ src, title, maxHeight }: { src: string; title: string; maxHeight: number }) {
  const { ref, height } = useFrameHeight(240)
  return (
    <iframe
      ref={ref}
      src={src}
      title={title}
      // Origine opaque : le script de la figure n'a accès ni à l'app ni au réseau.
      sandbox="allow-scripts"
      className="figure-frame"
      style={{ height: Math.min(height, maxHeight) }}
    />
  )
}

/** Figure interactive du prof, et sa version agrandie. */
function Figure({ slug, item }: { slug: string; item: FigureItem }) {
  const [big, setBig] = useState(false)
  const src = `amauta-fig://project/${slug}/${item.file}`
  return (
    <figure className="figure">
      <figcaption className="figure-head">
        <span className="figure-title">
          <InlineMarkdown text={item.title} />
        </span>
        <button className="btn-ghost btn-sm" title="Afficher la figure en grand" onClick={() => setBig(true)}>
          ⤢
        </button>
      </figcaption>
      <FigureFrame src={src} title={item.title} maxHeight={720} />
      {big && (
        <Modal title={<InlineMarkdown text={item.title} />} onClose={() => setBig(false)} className="modal-figure">
          <FigureFrame src={src} title={item.title} maxHeight={window.innerHeight - 150} />
        </Modal>
      )}
    </figure>
  )
}

function Message({ slug, item }: { slug: string; item: Exclude<ChatItem, ToolItem | FigureItem> }) {
  switch (item.kind) {
    case 'user':
      return (
        <div className="msg msg-user">
          {!!item.images?.length && <MessageImages slug={slug} files={item.images} />}
          {item.text && <Markdown text={item.text} />}
        </div>
      )
    case 'assistant':
      return (
        <div className="msg msg-assistant">
          <Markdown text={item.text} />
        </div>
      )
    case 'info':
      return <div className="msg-note">{item.text}</div>
    case 'error':
      return <div className="msg-error">{item.text}</div>
  }
}

function ToolGroup({ items }: { items: ToolItem[] }) {
  const [open, setOpen] = useState(false)
  const errors = items.filter((i) => i.status === 'error').length
  const running = items.some((i) => i.status === 'running')
  const collapsible = items.length > 4
  const shown = open || !collapsible ? items : items.slice(-3)
  return (
    <div className="tool-group">
      {collapsible && (
        <button className="tool-summary" onClick={() => setOpen(!open)}>
          {items.length} actions{errors ? ` · ${errors} refusée${errors > 1 ? 's' : ''}` : ''}
          {running ? ' · en cours' : ''} <span className="opacity-60">{open ? '— réduire' : '— tout voir'}</span>
        </button>
      )}
      <ul>
        {shown.map((t) => (
          <li key={t.id} className={cn('tool-item', `tool-${t.status}`)}>
            <span className="tool-icon" aria-hidden>
              {t.status === 'running' ? '' : t.status === 'ok' ? '✓' : '!'}
            </span>
            <span className="tool-label">
              <InlineMarkdown text={t.label} />
              {t.error && <span className="tool-error">{t.error}</span>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
