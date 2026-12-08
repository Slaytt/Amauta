import { memo } from 'react'
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  Handle,
  Position,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps
} from '@xyflow/react'
import { DEPTH_HINTS, type NodeView } from '@shared/types'
import { cn } from '../../lib/cn'
import { InlineMarkdown } from '../Markdown'

export type Highlight = 'focus' | 'prereq' | 'dependent' | 'dim' | null

// ------------------------------------------------------------------ carte concept

export type ConceptNodeData = {
  node: NodeView
  highlight: Highlight
  onToggle: (concept: string, done: boolean) => void
}
export type ConceptFlowNode = Node<ConceptNodeData, 'concept'>

function dejaVuTitle(n: NodeView): string {
  if (n.knownFrom.length) return `Déjà vu : validé dans ${n.knownFrom.join(', ')}`
  return 'Déjà vu : présent dans ton cerveau'
}

export const ConceptCard = memo(function ConceptCard({ data }: NodeProps<ConceptFlowNode>) {
  const { node, highlight, onToggle } = data
  return (
    <div
      className={cn('concept-card', highlight && `hl-${highlight}`, node.done && 'is-done')}
      title={node.role ? undefined : 'Clique pour modifier'}
    >
      <Handle type="source" position={Position.Top} id="out" className="flow-handle" />
      <Handle type="target" position={Position.Bottom} id="in" className="flow-handle" />
      <h3 className="card-title">
        <InlineMarkdown text={node.displayTitle} />
      </h3>
      <p className="card-role">
        {node.role ? <InlineMarkdown text={node.role} /> : <span className="card-role-empty">Rôle à préciser</span>}
      </p>
      <div className="card-foot">
        <span className={cn('depth-tag', `depth-${node.depth}`)} title={DEPTH_HINTS[node.depth]}>
          {node.depth}
        </span>
        {node.dejaVu && (
          <span className="dejavu-badge" title={dejaVuTitle(node)}>
            déjà vu
          </span>
        )}
        <label
          className="acquis nodrag"
          title={node.done ? `Acquis (validé par ${node.validatedBy === 'prof' ? 'le prof' : 'toi'})` : 'Marquer comme acquis'}
          onClick={(e) => e.stopPropagation()}
        >
          <input type="checkbox" checked={node.done} onChange={(e) => onToggle(node.concept, e.target.checked)} />
          <span className="acquis-box" aria-hidden />
          <span>{node.done && node.validatedBy === 'prof' ? 'acquis · prof' : 'acquis'}</span>
        </label>
      </div>
    </div>
  )
})

// ------------------------------------------------------------------ objectif

export type GoalNodeData = { goal: string; acquired: number; total: number; highlight: Highlight }
export type GoalFlowNode = Node<GoalNodeData, 'goal'>

export const GoalCard = memo(function GoalCard({ data }: NodeProps<GoalFlowNode>) {
  return (
    <div className={cn('goal-card', data.highlight && `hl-${data.highlight}`)}>
      <Handle type="target" position={Position.Bottom} id="in" className="flow-handle" />
      <div className="goal-label">Objectif</div>
      <div className="goal-text">
        {data.goal ? <InlineMarkdown text={data.goal} /> : <span className="opacity-60">Clique pour définir l’objectif du projet</span>}
      </div>
    </div>
  )
})

// ------------------------------------------------------------------ section

export type SectionNodeData = {
  id: string | null
  title: string
  index: number
  acquired: number
  total: number
  first: boolean
  last: boolean
  onRename: (id: string) => void
  onMove: (id: string, delta: number) => void
  onRemove: (id: string) => void
}
export type SectionFlowNode = Node<SectionNodeData, 'section'>

export const SectionBox = memo(function SectionBox({ data }: NodeProps<SectionFlowNode>) {
  const { id } = data
  return (
    <div className={cn('section-box', id === null && 'is-orphan')}>
      <header className="section-head">
        <span className="section-index">{id === null ? '—' : String(data.index + 1).padStart(2, '0')}</span>
        <h2 className="section-title">
          <InlineMarkdown text={data.title} />
        </h2>
        <span className="section-count">
          {data.total ? `${data.acquired} / ${data.total}` : 'vide'}
        </span>
        {id !== null && (
          <span className="section-tools nodrag nopan">
            <button disabled={data.first} onClick={() => data.onMove(id, -1)} title="Monter la section">
              ↑
            </button>
            <button disabled={data.last} onClick={() => data.onMove(id, 1)} title="Descendre la section">
              ↓
            </button>
            <button onClick={() => data.onRename(id)} title="Renommer">
              Renommer
            </button>
            <button onClick={() => data.onRemove(id)} title="Supprimer la section (ses notions restent)">
              ×
            </button>
          </span>
        )}
      </header>
      {data.total === 0 && <p className="section-empty">Aucune notion dans cette section.</p>}
    </div>
  )
})

// ------------------------------------------------------------------ arête de dépendance

export type DepEdgeData = { onRemove: () => void }
export type DepFlowEdge = Edge<DepEdgeData, 'dep'>

export function DepEdge(props: EdgeProps<DepFlowEdge>) {
  const { id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, style, markerEnd, selected, data } = props
  const [path, labelX, labelY] = getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition })
  return (
    <>
      <BaseEdge id={id} path={path} style={style} markerEnd={markerEnd} interactionWidth={18} />
      {selected && data && (
        <EdgeLabelRenderer>
          <button
            className="edge-remove nodrag nopan"
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
            onClick={data.onRemove}
          >
            Retirer ce lien
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  )
}
