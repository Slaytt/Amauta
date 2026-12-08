import { useCallback, useEffect, useRef, useState, type CSSProperties, type DragEvent } from 'react'
import type { GraphOp, ProjectView } from '@shared/types'
import { api } from '../lib/api'
import { cn } from '../lib/cn'
import { notify, notifyError } from '../lib/toast'
import { ATTACH_EVENT, isImageFile, type AttachDetail } from '../lib/images'
import { chatSelection } from '../lib/selection'
import { AsidePanel } from './chat/AsidePanel'
import { ChatPanel, useChatScale } from './chat/ChatPanel'
import { SelectionAsk } from './chat/SelectionAsk'
import { GraphView } from './graph/GraphView'
import { InlineMarkdown } from './Markdown'
import { PromptDialog } from './Modal'
import { NodeEditor } from './NodeEditor'
import { TopBar } from './TopBar'

const CHAT_EXPANDED_KEY = 'amauta:chatExpanded'

type Dialog =
  | { kind: 'node'; concept: string | null }
  | { kind: 'goal' }
  | { kind: 'section'; id: string | null }
  | null

export function ProjectScreen({ slug, onHome, onPreferences }: { slug: string; onHome: () => void; onPreferences: () => void }) {
  const [view, setView] = useState<ProjectView | null>(null)
  const [dialog, setDialog] = useState<Dialog>(null)
  const [dragging, setDragging] = useState(false)
  const [resourcesOpen, setResourcesOpen] = useState(false)
  // Chat en grand (graphe masqué) : préférence mémorisée d'une session à l'autre.
  const [chatExpanded, setChatExpanded] = useState(() => localStorage.getItem(CHAT_EXPANDED_KEY) === '1')
  const toggleChat = () =>
    setChatExpanded((v) => {
      localStorage.setItem(CHAT_EXPANDED_KEY, v ? '0' : '1')
      return !v
    })
  const dragDepth = useRef(0)
  const zoom = useChatScale()
  // Aparté : question à part, à côté du fil principal.
  const [aside, setAside] = useState<{ open: boolean; quote: string | null; focus: number }>({ open: false, quote: null, focus: 0 })
  const openAside = useCallback((quote: string | null) => {
    setAside((a) => ({ open: true, quote: quote ?? a.quote, focus: a.focus + 1 }))
  }, [])

  // ⌘K : ouvre l'aparté en citant le passage sélectionné dans le chat.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        openAside(chatSelection())
        window.getSelection()?.removeAllRanges()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openAside])
  useEffect(() => setAside({ open: false, quote: null, focus: 0 }), [slug])

  useEffect(() => {
    let alive = true
    api
      .openProject(slug)
      .then((v) => alive && setView(v))
      .catch((err) => {
        notifyError(err)
        onHome()
      })
    const off = api.onProjectChanged((v) => {
      if (v.project.id === slug) setView(v)
    })
    return () => {
      alive = false
      off()
    }
  }, [slug, onHome])

  const op = useCallback(
    async (o: GraphOp): Promise<boolean> => {
      try {
        setView(await api.graph(slug, o))
        return true
      } catch (err) {
        notifyError(err)
        return false
      }
    },
    [slug]
  )
  const fireOp = useCallback((o: GraphOp) => void op(o), [op])

  const reportResources = (res: { added: string[]; rejected: string[] }) => {
    if (res.added.length) notify(`${res.added.length} ressource${res.added.length > 1 ? 's' : ''} ajoutée${res.added.length > 1 ? 's' : ''}.`)
    if (res.rejected.length) notify(`Ignoré (PDF, Markdown ou texte uniquement) : ${res.rejected.join(', ')}`, 'error')
  }

  const onDrop = async (e: DragEvent) => {
    e.preventDefault()
    dragDepth.current = 0
    setDragging(false)
    const files = [...e.dataTransfer.files]
    // Les images vont au message en cours (aparté si on les dépose dessus), le reste aux ressources.
    const images = files.filter(isImageFile)
    if (images.length) {
      const thread = (e.target as Element).closest?.('.aside-panel') ? 'aside' : 'main'
      window.dispatchEvent(new CustomEvent<AttachDetail>(ATTACH_EVENT, { detail: { thread, files: images } }))
    }
    const paths = files.filter((f) => !isImageFile(f)).map((f) => api.getPathForFile(f)).filter(Boolean)
    if (!paths.length) return
    try {
      reportResources(await api.addResources(slug, paths))
    } catch (err) {
      notifyError(err)
    }
  }

  if (!view) return <div className="h-full" />
  const { project } = view

  return (
    <div
      className="flex h-full flex-col"
      onDragEnter={(e) => {
        if (![...e.dataTransfer.types].includes('Files')) return
        dragDepth.current++
        setDragging(true)
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1)
        if (dragDepth.current === 0) setDragging(false)
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => void onDrop(e)}
    >
      <TopBar
        onPreferences={onPreferences}
        right={
          <div className="counter" title="Notions acquises dans ce projet">
            <span className="progress">
              <span style={{ width: `${view.total ? (100 * view.acquired) / view.total : 0}%` }} />
            </span>
            <strong>
              {view.acquired} / {view.total}
            </strong>{' '}
            notions acquises
          </div>
        }
      >
        <button className="crumb" onClick={onHome}>
          Projets
        </button>
        <span className="crumb-sep">/</span>
        <span className="crumb-current">
          <InlineMarkdown text={project.title} />
        </span>
      </TopBar>

      <div
        className={cn('project-body', chatExpanded && 'chat-expanded', aside.open && 'aside-open')}
        style={{ '--chat-scale': zoom.scale } as CSSProperties}
      >
        <div className="graph-pane">
          <div className="graph-toolbar">
            <button className="btn-ghost btn-sm" onClick={() => setDialog({ kind: 'node', concept: null })}>
              + Notion
            </button>
            <button className="btn-ghost btn-sm" onClick={() => setDialog({ kind: 'section', id: null })}>
              + Section
            </button>
            <div className="relative">
              <button className="btn-ghost btn-sm" onClick={() => setResourcesOpen(!resourcesOpen)}>
                Ressources ({project.resources.length})
              </button>
              {resourcesOpen && (
                <div className="popover" onMouseLeave={() => setResourcesOpen(false)}>
                  {project.resources.length ? (
                    <ul>
                      {project.resources.map((r) => (
                        <li key={r}>
                          <button onClick={() => api.openResource(slug, r).catch(notifyError)}>{r.replace(/^resources\//, '')}</button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-ink-faint">Aucune ressource.</p>
                  )}
                  <button
                    className="btn-primary btn-sm w-full"
                    onClick={() =>
                      api
                        .pickResources(slug)
                        .then(reportResources)
                        .catch(notifyError)
                    }
                  >
                    Ajouter des fichiers…
                  </button>
                  <p className="popover-hint">ou glisse-les sur la fenêtre.</p>
                </div>
              )}
            </div>
            <button className="btn-ghost btn-sm" onClick={() => api.revealProject(slug).catch(notifyError)}>
              Dossier
            </button>
            <span className="graph-hint">
              Survole une carte pour voir ses prérequis. Tire depuis le point du haut d’une carte vers une autre : elle en devient
              le prérequis.
            </span>
          </div>
          <GraphView
            view={view}
            op={fireOp}
            onEditNode={(concept) => setDialog({ kind: 'node', concept })}
            onEditGoal={() => setDialog({ kind: 'goal' })}
            onRenameSection={(id) => setDialog({ kind: 'section', id })}
          />
          {!view.total && !project.groups.length && (
            <div className="graph-empty">
              <p>Le graphe est vide.</p>
              <p>Dépose un PDF sur la fenêtre puis demande au prof de proposer un graphe, ou ajoute des notions à la main.</p>
            </div>
          )}
        </div>
        <ChatPanel
          slug={slug}
          resourceCount={project.resources.length}
          expanded={chatExpanded}
          onToggleExpanded={toggleChat}
          zoom={zoom}
          asideOpen={aside.open}
          onAside={() => (aside.open && !chatSelection() ? setAside((a) => ({ ...a, open: false })) : openAside(chatSelection()))}
        />
        <AsidePanel
          slug={slug}
          open={aside.open}
          quote={aside.quote}
          onQuoteChange={(quote) => setAside((a) => ({ ...a, quote }))}
          focusToken={aside.focus}
          onClose={() => setAside((a) => ({ ...a, open: false }))}
        />
        <SelectionAsk onAsk={openAside} />
      </div>

      {dragging && (
        <div className="drop-overlay">
          <div>
            Dépose ici
            <span>PDF, Markdown, texte : ressources du projet · images : jointes à ton message</span>
          </div>
        </div>
      )}

      {dialog?.kind === 'node' && <NodeEditor view={view} concept={dialog.concept} op={op} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'goal' && (
        <PromptDialog
          title="Objectif du projet"
          label="Une phrase concrète (LaTeX entre $…$)"
          initial={project.goal}
          multiline
          onSubmit={(goal) => op({ op: 'setGoal', goal })}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'section' && (
        <PromptDialog
          title={dialog.id ? 'Renommer la section' : 'Nouvelle section'}
          label="Titre de la section"
          initial={dialog.id ? (project.groups.find((g) => g.id === dialog.id)?.title ?? '') : ''}
          confirmLabel={dialog.id ? 'Renommer' : 'Créer'}
          onSubmit={(title) => op({ op: 'upsertGroup', id: dialog.id ?? undefined, title })}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  )
}
