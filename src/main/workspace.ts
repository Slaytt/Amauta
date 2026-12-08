// Point d'entrée unique pour modifier un projet : utilisé à la fois par l'UI
// (IPC) et par les outils de Claude, pour que les deux suivent exactement les
// mêmes règles (résolution des concepts du cerveau, validations, cycles…).

import { EventEmitter } from 'node:events'
import { watch, type FSWatcher } from 'node:fs'
import {
  addEdge,
  addNode,
  findNode,
  GraphError,
  moveGroup,
  removeEdge,
  removeGroup,
  removeNode,
  updateNode,
  upsertGroup
} from '@shared/graph'
import { slugify, today } from '@shared/text'
import type { Depth, GraphOp, NodeView, Project, ProjectSummary, ProjectView, ValidatedBy } from '@shared/types'
import type { Brain } from './brain/brain'
import { PROJECT_FILE, type ProjectStore } from './projects/store'

export type Origin = 'user' | 'prof'

export interface AddConceptInput {
  id?: string
  title: string
  aliases?: string[]
  role: string
  depth: Depth
  group: string | null
}

export interface AddConceptResult {
  concept: string
  notes: string[]
  dejaVu: boolean
}

export class Workspace extends EventEmitter {
  private manualEdits = new Set<string>()
  private watcher: FSWatcher | null = null
  private watchTimer: NodeJS.Timeout | null = null

  constructor(
    readonly store: ProjectStore,
    readonly brain: Brain
  ) {
    super()
    store.on('changed', (slug: string) => this.emit('project-changed', slug))
    brain.on('changed', () => this.emit('brain-changed'))
  }

  // ------------------------------------------------------------ vues

  nodeViews(project: Project): NodeView[] {
    return project.nodes.map((n) => {
      const concept = this.brain.get(n.concept)
      const knownFrom = concept
        ? [...new Set(concept.validations.filter((v) => v.project !== project.id).map((v) => v.project || '?'))]
        : []
      return {
        ...n,
        displayTitle: concept?.title ?? n.title ?? n.concept,
        inBrain: !!concept,
        // Connu globalement hors de ce projet : note du cerveau sans historique
        // (écrite à la main) ou validée dans un autre projet.
        dejaVu: !!concept && (concept.validations.length === 0 || knownFrom.length > 0),
        knownFrom
      }
    })
  }

  view(slug: string): ProjectView {
    const project = this.store.get(slug)
    const nodes = this.nodeViews(project)
    return {
      project,
      nodes,
      dir: this.store.dir(slug),
      acquired: nodes.filter((n) => n.done).length,
      total: nodes.length
    }
  }

  summaries(): ProjectSummary[] {
    return this.store.list().map(({ project, updatedAt }) => ({
      id: project.id,
      title: project.title,
      goal: project.goal,
      total: project.nodes.length,
      acquired: project.nodes.filter((n) => n.done).length,
      updatedAt
    }))
  }

  // ------------------------------------------------------------ opérations

  /** Vrai si l'utilisateur a modifié le graphe depuis le dernier appel (puis remet à zéro). */
  consumeManualEdits(slug: string): boolean {
    const had = this.manualEdits.has(slug)
    this.manualEdits.delete(slug)
    return had
  }

  addConcept(slug: string, input: AddConceptInput): AddConceptResult {
    const notes: string[] = []
    const title = input.title.trim()
    if (!title) throw new GraphError('Le titre du concept est obligatoire.')
    let id = slugify(input.id?.trim() || title)
    if (!id) throw new GraphError(`Impossible de dériver un id de « ${input.id ?? title} ».`)
    if (input.id && id !== input.id) notes.push(`id normalisé en « ${id} »`)
    const aliases = (input.aliases ?? []).map((a) => a.trim()).filter(Boolean)

    // Un concept déjà présent dans le cerveau sous un autre id (titre ou alias
    // identique) est réutilisé, pour que la carte apparaisse « déjà vu ».
    const match = this.brain.findExact([id, title, ...aliases])
    if (match && match.id !== id) {
      notes.push(`concept déjà présent dans le cerveau sous l'id « ${match.id} » (${match.title}) : cet id est réutilisé`)
      id = match.id
    }

    this.store.mutate(slug, (p) => {
      let group = input.group?.trim() || null
      if (group && !p.groups.some((g) => g.id === group)) {
        const gid = slugify(group)
        if (!p.groups.some((g) => g.id === gid)) {
          upsertGroup(p, gid, group)
          notes.push(`section « ${gid} » créée automatiquement (renomme-la avec upsert_group)`)
        }
        group = gid
      }
      addNode(p, {
        concept: id,
        title,
        ...(aliases.length ? { aliases } : {}),
        role: input.role.trim(),
        depth: input.depth,
        group,
        done: false,
        validatedBy: null
      })
    })
    const dejaVu = this.nodeViews(this.store.get(slug)).find((n) => n.concept === id)?.dejaVu ?? false
    return { concept: id, notes, dejaVu }
  }

  /**
   * Marque un nœud acquis (ou non). Le passage à « acquis » ajoute une entrée
   * à l'historique `validations` du concept global (fichier créé au besoin).
   * Décocher ne retire rien du cerveau : l'historique est en ajout seul.
   * La validation garde le cadre (projet, objectif, rôle de la notion) et,
   * pour le prof, ce que l'utilisateur a démontré : de quoi la réexpliquer
   * plus tard dans un autre projet.
   */
  setDone(slug: string, concept: string, done: boolean, by: ValidatedBy, evidence?: string): void {
    const project = this.store.get(slug)
    const node = findNode(project, concept)
    if (!node) throw new GraphError(`Aucun nœud « ${concept} » dans ce projet.`)
    if (node.done === done) return
    if (done) {
      this.brain.addValidation(
        concept,
        { title: node.title ?? concept, aliases: node.aliases ?? [] },
        {
          date: today(),
          depth: node.depth,
          by,
          project: slug,
          context: validationContext(project.title, project.goal, node.role),
          ...(evidence?.trim() ? { evidence: evidence.trim().slice(0, MAX_EVIDENCE) } : {})
        }
      )
    }
    this.store.mutate(slug, (p) => updateNode(p, concept, { done, validatedBy: done ? by : null }))
  }

  /** Opération manuelle venant de l'UI. */
  apply(slug: string, op: GraphOp): ProjectView {
    switch (op.op) {
      case 'setGoal':
        this.store.mutate(slug, (p) => {
          p.goal = op.goal.trim()
        })
        break
      case 'upsertGroup':
        this.store.mutate(slug, (p) => {
          const title = op.title.trim()
          if (!title) throw new GraphError('Le titre de la section est obligatoire.')
          let id = op.id
          if (!id) {
            const base = slugify(title) || 'section'
            id = base
            for (let i = 2; p.groups.some((g) => g.id === id); i++) id = `${base}-${i}`
          }
          upsertGroup(p, id, title, op.position)
        })
        break
      case 'removeGroup':
        this.store.mutate(slug, (p) => removeGroup(p, op.id))
        break
      case 'moveGroup':
        this.store.mutate(slug, (p) => moveGroup(p, op.id, op.delta))
        break
      case 'addNode':
        this.addConcept(slug, op)
        break
      case 'updateNode':
        this.store.mutate(slug, (p) => {
          const patch = { ...op.patch }
          if (patch.title !== undefined) {
            patch.title = patch.title.trim()
            if (!patch.title) throw new GraphError('Le titre ne peut pas être vide.')
          }
          updateNode(p, op.concept, patch)
        })
        break
      case 'removeNode':
        this.store.mutate(slug, (p) => removeNode(p, op.concept))
        break
      case 'addEdge':
        this.store.mutate(slug, (p) => addEdge(p, op.from, op.to))
        break
      case 'removeEdge':
        this.store.mutate(slug, (p) => removeEdge(p, op.from, op.to))
        break
      case 'setDone':
        this.setDone(slug, op.concept, op.done, 'self')
        break
    }
    this.manualEdits.add(slug)
    return this.view(slug)
  }

  // ------------------------------------------------------------ fichier projet modifié à la main

  /** Surveille project.yaml du projet ouvert, pour suivre les éditions faites hors de l'app. */
  watchProject(slug: string): void {
    this.unwatchProject()
    try {
      this.watcher = watch(this.store.dir(slug), (_event, filename) => {
        if (filename?.toString() !== PROJECT_FILE) return
        if (this.watchTimer) clearTimeout(this.watchTimer)
        this.watchTimer = setTimeout(() => {
          if (!this.store.exists(slug) || !this.store.changedOnDisk(slug)) return
          try {
            this.store.reload(slug)
            this.manualEdits.add(slug)
            this.emit('project-changed', slug)
          } catch (err) {
            console.warn(`[projets] ${slug} : project.yaml illisible`, err)
          }
        }, 200)
      })
    } catch (err) {
      console.warn('[projets] watcher :', err)
    }
  }

  unwatchProject(): void {
    this.watcher?.close()
    this.watcher = null
    if (this.watchTimer) clearTimeout(this.watchTimer)
    this.watchTimer = null
  }
}

const MAX_EVIDENCE = 1000

/** « Projet « … » ; objectif : … ; rôle : … », enregistré avec chaque validation. */
export function validationContext(title: string, goal: string, role: string): string {
  const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n)}…` : t)
  return [`projet « ${title} »`, goal.trim() && `objectif : ${clip(goal.trim(), 300)}`, role.trim() && `rôle : ${clip(role.trim(), 300)}`]
    .filter(Boolean)
    .join(' ; ')
}
