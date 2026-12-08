import { useMemo, useState } from 'react'
import { slugify } from '@shared/text'
import { DEPTHS, DEPTH_HINTS, type Depth, type GraphOp, type ProjectView } from '@shared/types'
import { cn } from '../lib/cn'
import { InlineMarkdown } from './Markdown'
import { Modal } from './Modal'

interface Props {
  view: ProjectView
  /** null : nouveau nœud. */
  concept: string | null
  defaultGroup?: string | null
  op: (op: GraphOp) => Promise<boolean>
  onClose: () => void
}

export function NodeEditor({ view, concept, defaultGroup = null, op, onClose }: Props) {
  const node = useMemo(() => view.nodes.find((n) => n.concept === concept) ?? null, [view.nodes, concept])
  const isNew = concept === null
  const [title, setTitle] = useState(node?.title ?? node?.displayTitle ?? '')
  const [id, setId] = useState('')
  const [role, setRole] = useState(node?.role ?? '')
  const [depth, setDepth] = useState<Depth>(node?.depth ?? 'comprendre')
  const [group, setGroup] = useState<string | null>(node ? node.group : (defaultGroup ?? view.project.groups[0]?.id ?? null))
  const [busy, setBusy] = useState(false)

  if (!isNew && !node) return null

  const prerequisites = node ? view.project.edges.filter((e) => e.to === node.concept).map((e) => e.from) : []
  const dependents = node ? view.project.edges.filter((e) => e.from === node.concept).map((e) => e.to) : []
  const titleOf = (c: string) => (c === 'goal' ? 'Objectif' : (view.nodes.find((n) => n.concept === c)?.displayTitle ?? c))

  const save = async () => {
    setBusy(true)
    let ok: boolean
    if (isNew) {
      ok = await op({ op: 'addNode', title, id: id.trim() || undefined, role, depth, group })
    } else {
      const patch: Extract<GraphOp, { op: 'updateNode' }>['patch'] = {}
      if (!node!.inBrain && title !== (node!.title ?? node!.displayTitle)) patch.title = title
      if (role !== node!.role) patch.role = role
      if (depth !== node!.depth) patch.depth = depth
      if (group !== node!.group) patch.group = group
      ok = Object.keys(patch).length ? await op({ op: 'updateNode', concept: node!.concept, patch }) : true
    }
    setBusy(false)
    if (ok) onClose()
  }

  const remove = async () => {
    if (!node) return
    setBusy(true)
    const ok = await op({ op: 'removeNode', concept: node.concept })
    setBusy(false)
    if (ok) onClose()
  }

  return (
    <Modal
      title={isNew ? 'Nouvelle notion' : <InlineMarkdown text={node!.displayTitle} />}
      onClose={onClose}
      wide
      footer={
        <>
          {!isNew && (
            <button className="btn-danger mr-auto" disabled={busy} onClick={() => void remove()}>
              Retirer du graphe
            </button>
          )}
          <button className="btn-ghost" onClick={onClose}>
            Annuler
          </button>
          <button className="btn-primary" disabled={busy || !title.trim()} onClick={() => void save()}>
            {isNew ? 'Ajouter' : 'Enregistrer'}
          </button>
        </>
      }
    >
      {node?.dejaVu && (
        <p className="info-strip info-indigo">
          Déjà vu{node.knownFrom.length ? ` : validé dans ${node.knownFrom.join(', ')}` : ' : présent dans ton cerveau'}. Il
          reste à comprendre son rôle dans ce projet.
        </p>
      )}
      {node?.done && (
        <p className="info-strip info-moss">Acquis dans ce projet (validé par {node.validatedBy === 'prof' ? 'le prof' : 'toi'}).</p>
      )}

      <div className="grid grid-cols-[1fr_200px] gap-4">
        <label className="field">
          <span className="field-label">Titre</span>
          <input
            value={node?.inBrain ? node.displayTitle : title}
            disabled={!!node?.inBrain}
            autoFocus={isNew}
            placeholder="Analyse en composantes principales"
            onChange={(e) => setTitle(e.target.value)}
          />
          {node?.inBrain && <span className="field-help">Titre défini dans le fichier du cerveau.</span>}
          {title && !node?.inBrain && <span className="field-preview"><InlineMarkdown text={title} /></span>}
        </label>
        <label className="field">
          <span className="field-label">Identifiant</span>
          <input
            value={isNew ? id : node!.concept}
            disabled={!isNew}
            placeholder={slugify(title) || 'auto'}
            onChange={(e) => setId(e.target.value)}
          />
        </label>
      </div>

      <label className="field">
        <span className="field-label">À quoi sert cette notion dans ce projet ?</span>
        <textarea rows={2} value={role} placeholder="Sert à construire la projection $P$" onChange={(e) => setRole(e.target.value)} />
        {role && <span className="field-preview"><InlineMarkdown text={role} /></span>}
      </label>

      <div className="field">
        <span className="field-label">Profondeur visée</span>
        <div className="depth-picker">
          {DEPTHS.map((d) => (
            <button
              key={d}
              type="button"
              className={cn('depth-tag', `depth-${d}`, depth === d && 'is-picked')}
              title={DEPTH_HINTS[d]}
              onClick={() => setDepth(d)}
            >
              {d}
            </button>
          ))}
        </div>
        <span className="field-help">{DEPTH_HINTS[depth]}</span>
      </div>

      <label className="field">
        <span className="field-label">Section</span>
        <select value={group ?? ''} onChange={(e) => setGroup(e.target.value || null)}>
          <option value="">Sans section</option>
          {view.project.groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.title}
            </option>
          ))}
        </select>
      </label>

      {node && (prerequisites.length > 0 || dependents.length > 0) && (
        <div className="deps">
          <div>
            <span className="field-label">Prérequis</span>
            <ul>
              {prerequisites.length ? prerequisites.map((c) => <li key={c}><InlineMarkdown text={titleOf(c)} /></li>) : <li className="opacity-60">aucun</li>}
            </ul>
          </div>
          <div>
            <span className="field-label">Sert à</span>
            <ul>
              {dependents.length ? dependents.map((c) => <li key={c}><InlineMarkdown text={titleOf(c)} /></li>) : <li className="opacity-60">rien pour l’instant</li>}
            </ul>
          </div>
        </div>
      )}
    </Modal>
  )
}
