import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Background,
  ConnectionMode,
  Controls,
  MarkerType,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useViewportStore,
  type Connection,
  type Edge,
  type EdgeChangeset,
  type Node,
  type NodeMouseHandler
} from '@xyflow/react'
import { directDependentsOf, prerequisitesOf } from '@shared/graph'
import { GOAL_ID, type GraphOp, type ProjectView } from '@shared/types'
import { CARD_H, CARD_W, computeLayout } from './layout'
import {
  ConceptCard,
  DepEdge,
  GoalCard,
  SectionBox,
  type ConceptFlowNode,
  type DepFlowEdge,
  type GoalFlowNode,
  type Highlight,
  type SectionFlowNode
} from './nodes'

const nodeTypes = { concept: ConceptCard, goal: GoalCard, section: SectionBox }
const edgeTypes = { dep: DepEdge }

const EDGE_COLORS = {
  base: '#b9ae9e',
  chain: '#b0502a',
  dependent: '#3c4d7a',
  selected: '#1f1b16'
}

interface Props {
  view: ProjectView
  op: (op: GraphOp) => void
  onEditNode: (concept: string) => void
  onEditGoal: () => void
  onRenameSection: (id: string) => void
}

export function GraphView(props: Props) {
  return (
    <ReactFlowProvider>
      <Flow {...props} />
    </ReactFlowProvider>
  )
}

function Flow({ view, op, onEditNode, onEditGoal, onRenameSection }: Props) {
  const { project, nodes: nodeViews } = view
  const [hovered, setHovered] = useState<string | null>(null)
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null)
  const { setViewport } = useReactFlow()
  const paneW = useViewportStore((s) => s.width)
  const paneH = useViewportStore((s) => s.height)

  const layout = useMemo(() => computeLayout(project), [project])

  // Survol : prérequis (directs et indirects) mis en évidence, dépendants directs en second plan.
  const hl = useMemo(() => {
    if (!hovered) return null
    return {
      prereqs: prerequisitesOf(project.edges, hovered),
      dependents: directDependentsOf(project.edges, hovered)
    }
  }, [hovered, project.edges])

  const highlightOf = useCallback(
    (id: string): Highlight => {
      if (!hl) return null
      if (id === hovered) return 'focus'
      if (hl.prereqs.has(id)) return 'prereq'
      if (hl.dependents.has(id)) return 'dependent'
      return 'dim'
    },
    [hl, hovered]
  )

  const onToggle = useCallback((concept: string, done: boolean) => op({ op: 'setDone', concept, done }), [op])

  const nodes = useMemo<Node[]>(() => {
    const byId = new Map(nodeViews.map((n) => [n.concept, n]))
    const goal: GoalFlowNode = {
      id: GOAL_ID,
      type: 'goal',
      position: { x: layout.goal.x, y: layout.goal.y },
      width: layout.goal.width,
      height: layout.goal.height,
      data: { goal: project.goal, acquired: view.acquired, total: view.total, highlight: highlightOf(GOAL_ID) },
      draggable: false,
      selectable: false,
      zIndex: 2
    }
    const sections: SectionFlowNode[] = layout.sections.map((s, i) => ({
      id: `section:${s.id ?? '∅'}`,
      type: 'section',
      position: { x: s.x, y: s.y },
      width: s.width,
      height: s.height,
      data: {
        id: s.id,
        title: s.title,
        index: s.index,
        total: s.concepts.length,
        acquired: s.concepts.filter((c) => byId.get(c)?.done).length,
        first: i === 0,
        last: i === layout.sections.length - 1 || (i === layout.sections.length - 2 && layout.sections.at(-1)?.id === null),
        onRename: onRenameSection,
        onMove: (id, delta) => op({ op: 'moveGroup', id, delta }),
        onRemove: (id) => op({ op: 'removeGroup', id })
      },
      draggable: false,
      selectable: false,
      connectable: false,
      focusable: false,
      zIndex: 0
    }))
    const cards: ConceptFlowNode[] = nodeViews.flatMap((n) => {
      const pos = layout.cards.get(n.concept)
      if (!pos) return []
      return [
        {
          id: n.concept,
          type: 'concept',
          position: pos,
          width: CARD_W,
          height: CARD_H,
          data: { node: n, highlight: highlightOf(n.concept), onToggle },
          draggable: false,
          selectable: false,
          zIndex: 2
        }
      ]
    })
    return [...sections, goal, ...cards]
  }, [layout, nodeViews, project.goal, view.acquired, view.total, highlightOf, onToggle, onRenameSection, op])

  const edges = useMemo<Edge[]>(() => {
    return project.edges.map((e): DepFlowEdge => {
      const id = `${e.from}->${e.to}`
      let color = EDGE_COLORS.base
      let width = 1.4
      let opacity = 1
      let zIndex = 1
      if (id === selectedEdge) {
        color = EDGE_COLORS.selected
        width = 2.4
      } else if (hl && hovered) {
        if (hl.prereqs.has(e.from) && (e.to === hovered || hl.prereqs.has(e.to))) {
          color = EDGE_COLORS.chain
          width = 2.2
          zIndex = 3
        } else if (e.from === hovered) {
          color = EDGE_COLORS.dependent
          width = 2
          zIndex = 3
        } else opacity = 0.12
      }
      return {
        id,
        type: 'dep',
        source: e.from,
        target: e.to,
        sourceHandle: 'out',
        targetHandle: 'in',
        selected: id === selectedEdge,
        // Au survol, la chaîne de prérequis passe au-dessus des cartes (estompées).
        zIndex,
        style: { stroke: color, strokeWidth: width, opacity },
        markerEnd: { type: MarkerType.ArrowClosed, color, width: 14, height: 14 },
        data: {
          onRemove: () => {
            setSelectedEdge(null)
            op({ op: 'removeEdge', from: e.from, to: e.to })
          }
        }
      }
    })
  }, [project.edges, hl, hovered, selectedEdge, op])

  // Cadrage : toute la largeur du graphe, ancré en haut (l'objectif reste visible) ;
  // on fait défiler vers le bas pour les sections suivantes. Recadré quand
  // l'ensemble des nœuds change, tant que l'utilisateur n'a pas bougé la vue.
  const userMoved = useRef(false)
  const shapeKey = `${nodeViews.map((n) => n.concept).join('|')}#${project.groups.map((g) => g.id).join('|')}`
  const frame = useCallback(
    (duration: number) => {
      if (!paneW || !paneH) return
      const pad = 40
      const zoom = Math.min(1, Math.max(0.35, (paneW - 2 * pad) / layout.width))
      const fits = layout.height * zoom + 2 * pad <= paneH
      void setViewport(
        { x: (paneW - layout.width * zoom) / 2, y: fits ? (paneH - layout.height * zoom) / 2 : pad, zoom },
        { duration }
      )
    },
    [paneW, paneH, layout.width, layout.height, setViewport]
  )
  const framed = useRef(false)
  useEffect(() => {
    if (!paneW || !paneH) return
    if (!framed.current) {
      framed.current = true
      frame(0)
    } else if (!userMoved.current) {
      frame(300)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shapeKey, paneW, paneH])

  const onNodeMouseEnter: NodeMouseHandler = (_e, node) => {
    if (node.type === 'concept' || node.type === 'goal') setHovered(node.id)
  }
  const onNodeMouseLeave: NodeMouseHandler = () => setHovered(null)
  const onNodeClick: NodeMouseHandler = (_e, node) => {
    if (node.type === 'concept') onEditNode(node.id)
    else if (node.type === 'goal') onEditGoal()
  }

  // Le point du haut d'une carte « sort » vers ses dépendants, celui du bas reçoit ses prérequis.
  // En mode Loose, on peut tirer dans les deux sens : on remet l'arête dans le bon sens.
  const onConnect = (c: Connection) => {
    if (!c.source || !c.target || c.source === c.target) return
    const fromBottom = c.sourceHandle === 'in'
    const from = fromBottom ? c.target : c.source
    const to = fromBottom ? c.source : c.target
    if (from === GOAL_ID) return
    op({ op: 'addEdge', from, to })
  }

  // Un clic sur un autre lien produit « sélectionner B » et « désélectionner A »,
  // dans un ordre quelconque : la sélection l'emporte.
  const onEdgesChange = (changes: EdgeChangeset) => {
    const changed = changes.getByType('select')
    const picked = changed.find((c) => c.selected)
    if (picked) setSelectedEdge(picked.id)
    else if (changed.length) setSelectedEdge((cur) => (changed.some((c) => c.id === cur) ? null : cur))
  }

  const onEdgesDelete = (deleted: Edge[]) => {
    setSelectedEdge(null)
    for (const e of deleted) op({ op: 'removeEdge', from: e.source, to: e.target })
  }

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      onNodeMouseEnter={onNodeMouseEnter}
      onNodeMouseLeave={onNodeMouseLeave}
      onNodeClick={onNodeClick}
      onConnect={onConnect}
      onEdgesChange={onEdgesChange}
      onEdgesDelete={onEdgesDelete}
      onPaneClick={() => setSelectedEdge(null)}
      onMoveStart={(event) => {
        if (event) userMoved.current = true
      }}
      nodesDraggable={false}
      nodesConnectable
      elementsSelectable
      elevateEdgesOnSelect={false}
      connectionMode={ConnectionMode.Loose}
      connectionLineStyle={{ stroke: EDGE_COLORS.chain, strokeWidth: 2 }}
      deleteKeyCode={['Backspace', 'Delete']}
      panOnScroll
      zoomOnScroll={false}
      zoomOnPinch
      minZoom={0.08}
      maxZoom={1.6}
>
      <Background color="#d6cdbd" gap={24} size={1.3} />
      <Controls
        showInteractive={false}
        position="bottom-left"
        fitViewOptions={{ padding: '6%', maxZoom: 1, duration: 300 }}
      />
    </ReactFlow>
  )
}
