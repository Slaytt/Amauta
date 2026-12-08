// Opérations pures sur le graphe d'un projet. Elles modifient l'objet Project
// passé en argument et lèvent une GraphError (message en français, lisible par
// l'utilisateur comme par Claude) quand l'opération est invalide.

import { GOAL_ID, type Depth, type Project, type ProjectEdge, type ProjectNode } from './types'
import { isValidId } from './text'

export class GraphError extends Error {}

export function findNode(p: Project, concept: string): ProjectNode | undefined {
  return p.nodes.find((n) => n.concept === concept)
}

function requireNode(p: Project, concept: string): ProjectNode {
  const node = findNode(p, concept)
  if (!node) throw new GraphError(`Aucun nœud « ${concept} » dans ce projet.`)
  return node
}

export function addNode(p: Project, node: ProjectNode): void {
  if (node.concept === GOAL_ID) {
    throw new GraphError(`L'id « ${GOAL_ID} » est réservé à l'objectif du projet.`)
  }
  if (!isValidId(node.concept)) {
    throw new GraphError(`Id invalide « ${node.concept} » : utilise du kebab-case ASCII (ex. « analyse-en-composantes »).`)
  }
  if (findNode(p, node.concept)) {
    throw new GraphError(`Le nœud « ${node.concept} » existe déjà dans ce projet.`)
  }
  if (node.group !== null && !p.groups.some((g) => g.id === node.group)) {
    throw new GraphError(`Section inconnue « ${node.group} ».`)
  }
  p.nodes.push(node)
}

export interface NodeChanges {
  title?: string
  role?: string
  depth?: Depth
  group?: string | null
  done?: boolean
  validatedBy?: ProjectNode['validatedBy']
}

export function updateNode(p: Project, concept: string, changes: NodeChanges): ProjectNode {
  const node = requireNode(p, concept)
  if (changes.group !== undefined && changes.group !== null && !p.groups.some((g) => g.id === changes.group)) {
    throw new GraphError(`Section inconnue « ${changes.group} ».`)
  }
  if (changes.title !== undefined) node.title = changes.title
  if (changes.role !== undefined) node.role = changes.role
  if (changes.depth !== undefined) node.depth = changes.depth
  if (changes.group !== undefined) node.group = changes.group
  if (changes.done !== undefined) node.done = changes.done
  if (changes.validatedBy !== undefined) node.validatedBy = changes.validatedBy
  return node
}

export function removeNode(p: Project, concept: string): void {
  requireNode(p, concept)
  p.nodes = p.nodes.filter((n) => n.concept !== concept)
  p.edges = p.edges.filter((e) => e.from !== concept && e.to !== concept)
}

/** Vrai s'il existe un chemin de `start` vers `target` en suivant les arêtes. */
export function reaches(edges: ProjectEdge[], start: string, target: string): boolean {
  const next = new Map<string, string[]>()
  for (const e of edges) next.set(e.from, [...(next.get(e.from) ?? []), e.to])
  const seen = new Set<string>()
  const stack = [start]
  while (stack.length) {
    const cur = stack.pop()!
    if (cur === target) return true
    if (seen.has(cur)) continue
    seen.add(cur)
    stack.push(...(next.get(cur) ?? []))
  }
  return false
}

export function addEdge(p: Project, from: string, to: string): void {
  if (from === GOAL_ID) throw new GraphError("L'objectif ne peut pas être le prérequis d'un autre nœud.")
  requireNode(p, from)
  if (to !== GOAL_ID) requireNode(p, to)
  if (from === to) throw new GraphError('Un nœud ne peut pas être son propre prérequis.')
  if (p.edges.some((e) => e.from === from && e.to === to)) {
    throw new GraphError(`L'arête ${from} → ${to} existe déjà.`)
  }
  if (reaches(p.edges, to, from)) {
    throw new GraphError(`L'arête ${from} → ${to} créerait un cycle (« ${to} » est déjà un prérequis de « ${from} »).`)
  }
  p.edges.push({ from, to })
}

export function removeEdge(p: Project, from: string, to: string): void {
  const before = p.edges.length
  p.edges = p.edges.filter((e) => !(e.from === from && e.to === to))
  if (p.edges.length === before) throw new GraphError(`Aucune arête ${from} → ${to}.`)
}

export function upsertGroup(p: Project, id: string, title: string, position?: number): void {
  if (!isValidId(id)) throw new GraphError(`Id de section invalide « ${id} » : utilise du kebab-case ASCII.`)
  const existing = p.groups.find((g) => g.id === id)
  if (existing) existing.title = title
  if (position === undefined && existing) return
  const group = existing ?? { id, title }
  const rest = p.groups.filter((g) => g.id !== id)
  const at = position === undefined ? rest.length : Math.max(0, Math.min(rest.length, position))
  rest.splice(at, 0, group)
  p.groups = rest
}

export function removeGroup(p: Project, id: string): void {
  if (!p.groups.some((g) => g.id === id)) throw new GraphError(`Section inconnue « ${id} ».`)
  p.groups = p.groups.filter((g) => g.id !== id)
  for (const n of p.nodes) if (n.group === id) n.group = null
}

export function moveGroup(p: Project, id: string, delta: number): void {
  const index = p.groups.findIndex((g) => g.id === id)
  if (index < 0) throw new GraphError(`Section inconnue « ${id} ».`)
  const target = Math.max(0, Math.min(p.groups.length - 1, index + delta))
  const [group] = p.groups.splice(index, 1)
  p.groups.splice(target, 0, group)
}

/** Tous les prérequis (directs et indirects) d'un nœud. */
export function prerequisitesOf(edges: ProjectEdge[], id: string): Set<string> {
  const prev = new Map<string, string[]>()
  for (const e of edges) prev.set(e.to, [...(prev.get(e.to) ?? []), e.from])
  const out = new Set<string>()
  const stack = [...(prev.get(id) ?? [])]
  while (stack.length) {
    const cur = stack.pop()!
    if (out.has(cur)) continue
    out.add(cur)
    stack.push(...(prev.get(cur) ?? []))
  }
  return out
}

/** Nœuds qui dépendent directement d'un nœud. */
export function directDependentsOf(edges: ProjectEdge[], id: string): Set<string> {
  return new Set(edges.filter((e) => e.from === id).map((e) => e.to))
}
