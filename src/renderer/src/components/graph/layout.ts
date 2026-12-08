// Layout automatique du graphe : l'objectif en haut, puis une bande par
// section dans l'ordre du projet. Dans chaque section, dagre (rankdir BT)
// range les nœuds par niveau de dépendance (prérequis en bas) et minimise les
// croisements ; chaque niveau devient une rangée de cartes, coupée au-delà de
// MAX_PER_ROW cartes.

import dagre from '@dagrejs/dagre'
import type { Project, ProjectEdge } from '@shared/types'

export const CARD_W = 264
export const CARD_H = 124
export const COL_GAP = 28
export const ROW_GAP = 64
export const MAX_PER_ROW = 5
export const SECTION_PAD_X = 32
export const SECTION_PAD_TOP = 64
export const SECTION_PAD_BOTTOM = 32
export const SECTION_EMPTY_H = 128
export const SECTION_GAP = 64
export const GOAL_W = 560
export const GOAL_H = 116
export const GOAL_GAP = 96

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface SectionLayout extends Rect {
  /** null : nœuds sans section (ou dont la section n'existe plus). */
  id: string | null
  title: string
  index: number
  concepts: string[]
}

export interface GraphLayout {
  /** Dimensions totales du graphe. */
  width: number
  height: number
  goal: Rect
  sections: SectionLayout[]
  cards: Map<string, { x: number; y: number }>
}

const rowWidth = (n: number) => n * CARD_W + Math.max(0, n - 1) * COL_GAP

/** Rangées de cartes d'une section, de haut en bas. */
export function sectionRows(ids: string[], edges: ProjectEdge[]): string[][] {
  if (!ids.length) return []
  const g = new dagre.graphlib.Graph()
  g.setGraph({ rankdir: 'BT', nodesep: COL_GAP, ranksep: ROW_GAP })
  g.setDefaultEdgeLabel(() => ({}))
  const inSection = new Set(ids)
  for (const id of ids) g.setNode(id, { width: CARD_W, height: CARD_H })
  for (const e of edges) if (inSection.has(e.from) && inSection.has(e.to)) g.setEdge(e.from, e.to)
  dagre.layout(g)

  const ranks = new Map<number, { id: string; x: number }[]>()
  for (const id of ids) {
    const { x, y } = g.node(id)
    const key = Math.round(y)
    ranks.set(key, [...(ranks.get(key) ?? []), { id, x }])
  }
  const rows: string[][] = []
  for (const key of [...ranks.keys()].sort((a, b) => a - b)) {
    const row = ranks.get(key)!.sort((a, b) => a.x - b.x).map((n) => n.id)
    for (let i = 0; i < row.length; i += MAX_PER_ROW) rows.push(row.slice(i, i + MAX_PER_ROW))
  }
  return rows
}

export function computeLayout(project: Project): GraphLayout {
  const known = new Set(project.groups.map((g) => g.id))
  const inputs: { id: string | null; title: string; concepts: string[] }[] = project.groups.map((g) => ({
    id: g.id,
    title: g.title,
    concepts: project.nodes.filter((n) => n.group === g.id).map((n) => n.concept)
  }))
  const orphans = project.nodes.filter((n) => !n.group || !known.has(n.group)).map((n) => n.concept)
  if (orphans.length) inputs.push({ id: null, title: 'Sans section', concepts: orphans })

  const rowsBySection = inputs.map((s) => sectionRows(s.concepts, project.edges))
  const inner = Math.max(rowWidth(3), ...rowsBySection.flatMap((rows) => rows.map((r) => rowWidth(r.length))))
  const width = Math.max(inner + 2 * SECTION_PAD_X, GOAL_W + 80)

  const cards = new Map<string, { x: number; y: number }>()
  const sections: SectionLayout[] = []
  let y = GOAL_H + GOAL_GAP
  inputs.forEach((s, index) => {
    const rows = rowsBySection[index]
    const height = rows.length
      ? SECTION_PAD_TOP + rows.length * CARD_H + (rows.length - 1) * ROW_GAP + SECTION_PAD_BOTTOM
      : SECTION_EMPTY_H
    rows.forEach((row, r) => {
      const start = (width - rowWidth(row.length)) / 2
      row.forEach((id, c) => {
        cards.set(id, { x: start + c * (CARD_W + COL_GAP), y: y + SECTION_PAD_TOP + r * (CARD_H + ROW_GAP) })
      })
    })
    sections.push({ id: s.id, title: s.title, index, concepts: s.concepts, x: 0, y, width, height })
    y += height + SECTION_GAP
  })

  const height = sections.length ? y - SECTION_GAP : GOAL_H
  return { width, height, goal: { x: (width - GOAL_W) / 2, y: 0, width: GOAL_W, height: GOAL_H }, sections, cards }
}
