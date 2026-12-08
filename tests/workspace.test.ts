import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Brain } from '../src/main/brain/brain'
import { parseProject, ProjectStore, serializeProject } from '../src/main/projects/store'
import { Workspace } from '../src/main/workspace'
import { describeGraph } from '../src/main/agent/tools'
import { GraphError, prerequisitesOf } from '../src/shared/graph'
import { contextPreamble } from '../src/main/agent/prompt'

let tmp: string
let brain: Brain
let ws: Workspace
let slug: string

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'amauta-ws-'))
  const brainDir = join(tmp, 'brain')
  brain = new Brain()
  brain.setRoot(brainDir)
  writeFileSync(
    join(brainDir, 'acp.md'),
    '---\nid: acp\ntitle: Analyse en composantes principales\naliases: [ACP, PCA]\nvalidations:\n  - date: 2026-11-02\n    depth: comprendre\n    by: self\n    project: ancien-projet\n---\n'
  )
  brain.rebuild()
  ws = new Workspace(new ProjectStore(join(tmp, 'projects')), brain)
  slug = ws.store.create('Paper faisceaux — interprétabilité', 'Reproduire Table 2').id
})

afterEach(() => {
  brain.close()
  rmSync(tmp, { recursive: true, force: true })
})

describe('ProjectStore', () => {
  it('crée un projet avec un slug unique', () => {
    expect(slug).toBe('paper-faisceaux-interpretabilite')
    expect(ws.store.create('Paper faisceaux — interprétabilité', '').id).toBe('paper-faisceaux-interpretabilite-2')
    expect(ws.summaries().map((p) => p.id).sort()).toEqual([slug, `${slug}-2`])
  })

  it('relit le YAML écrit (aller-retour)', () => {
    ws.apply(slug, { op: 'upsertGroup', title: 'Les 5 étapes' })
    ws.apply(slug, { op: 'addNode', title: 'Projection $P$', role: 'Le cœur du calcul', depth: 'calculer', group: 'les-5-etapes' })
    const text = readFileSync(ws.store.file(slug), 'utf8')
    expect(parseProject(text, slug)).toEqual(ws.store.get(slug))
    expect(serializeProject(parseProject(text, slug))).toBe(text)
    expect(text).toContain('concept: projection-p')
  })

  it('copie les ressources acceptées', () => {
    const pdf = join(tmp, 'paper.pdf')
    const doc = join(tmp, 'notes.docx')
    writeFileSync(pdf, '%PDF-1.4')
    writeFileSync(doc, 'x')
    expect(ws.store.addResources(slug, [pdf, doc])).toEqual({ added: ['resources/paper.pdf'], rejected: ['notes.docx'] })
    expect(ws.store.addResources(slug, [pdf]).added).toEqual(['resources/paper (2).pdf'])
    expect(ws.store.get(slug).resources).toEqual(['resources/paper.pdf', 'resources/paper (2).pdf'])
  })
})

describe('Workspace', () => {
  it('marque « déjà vu » un concept connu du cerveau, même ajouté sous un autre nom', () => {
    const res = ws.addConcept(slug, { title: 'PCA', role: 'Sert à construire la projection P', depth: 'comprendre', group: null })
    expect(res.concept).toBe('acp')
    expect(res.dejaVu).toBe(true)
    const node = ws.view(slug).nodes[0]
    expect(node).toMatchObject({ concept: 'acp', displayTitle: 'Analyse en composantes principales', dejaVu: true, done: false })
    expect(node.knownFrom).toEqual(['ancien-projet'])
  })

  it("n'affiche pas « déjà vu » pour un concept nouveau", () => {
    const res = ws.addConcept(slug, { title: 'Faisceau cellulaire', role: 'r', depth: 'intuition', group: null })
    expect(res).toMatchObject({ concept: 'faisceau-cellulaire', dejaVu: false })
  })

  it('crée automatiquement une section inconnue', () => {
    const res = ws.addConcept(slug, { title: 'X', role: 'r', depth: 'vocabulaire', group: 'Fondations' })
    expect(ws.store.get(slug).groups).toEqual([{ id: 'fondations', title: 'Fondations' }])
    expect(res.notes.join()).toContain('créée automatiquement')
  })

  it('cocher « acquis » écrit une validation self dans le fichier concept global', () => {
    ws.addConcept(slug, { title: 'Projection $P$', role: 'r', depth: 'calculer', group: null })
    ws.apply(slug, { op: 'setDone', concept: 'projection-p', done: true })
    const file = readFileSync(join(tmp, 'brain', 'projection-p.md'), 'utf8')
    expect(file).toContain('title: Projection $P$')
    expect(file).toMatch(/validations:\n {2}- date: \d{4}-\d{2}-\d{2}\n {4}depth: calculer\n {4}by: self\n {4}project: paper-faisceaux-interpretabilite/)
    const view = ws.view(slug)
    expect(view.acquired).toBe(1)
    expect(view.nodes[0]).toMatchObject({ done: true, validatedBy: 'self', inBrain: true, dejaVu: false })

    // Décocher ne retire rien de l'historique ; recocher ajoute une entrée.
    ws.apply(slug, { op: 'setDone', concept: 'projection-p', done: false })
    expect(brain.get('projection-p')!.validations).toHaveLength(1)
    ws.setDone(slug, 'projection-p', true, 'prof')
    expect(brain.get('projection-p')!.validations.map((v) => v.by)).toEqual(['self', 'prof'])
  })

  it('garde avec chaque validation le cadre du projet et, pour le prof, ce qui a été démontré', () => {
    ws.addConcept(slug, { title: 'Projection $P$', role: 'Sert à construire le faisceau quotient', depth: 'calculer', group: null })
    ws.apply(slug, { op: 'setGoal', goal: 'Comprendre le cobord' })
    ws.apply(slug, { op: 'setDone', concept: 'projection-p', done: true })
    ws.apply(slug, { op: 'setDone', concept: 'projection-p', done: false })
    ws.setDone(slug, 'projection-p', true, 'prof', 'A calculé $P^2 = P$ sur l’exemple $\\mathbb{R}^2$.')
    const [self, prof] = brain.get('projection-p')!.validations
    const title = ws.store.get(slug).title
    expect(self.context).toBe(`projet « ${title} » ; objectif : Comprendre le cobord ; rôle : Sert à construire le faisceau quotient`)
    expect(self.evidence).toBeUndefined()
    expect(prof).toMatchObject({ by: 'prof', evidence: 'A calculé $P^2 = P$ sur l’exemple $\\mathbb{R}^2$.' })
    // Relu depuis le fichier (index reconstruit) : identique.
    brain.setRoot(join(tmp, 'brain'))
    expect(brain.get('projection-p')!.validations[1].evidence).toBe(prof.evidence)
  })

  it('valide le concept existant du cerveau (ajout à son historique)', () => {
    ws.addConcept(slug, { title: 'ACP', role: 'r', depth: 'calculer', group: null })
    ws.apply(slug, { op: 'setDone', concept: 'acp', done: true })
    expect(brain.get('acp')!.validations.map((v) => v.project)).toEqual(['ancien-projet', slug])
  })

  it('gère les arêtes, l’objectif et refuse les cycles', () => {
    for (const title of ['A', 'B', 'C']) ws.addConcept(slug, { title, role: 'r', depth: 'utiliser', group: null })
    ws.apply(slug, { op: 'addEdge', from: 'a', to: 'b' })
    ws.apply(slug, { op: 'addEdge', from: 'b', to: 'c' })
    ws.apply(slug, { op: 'addEdge', from: 'c', to: 'goal' })
    expect(() => ws.apply(slug, { op: 'addEdge', from: 'c', to: 'a' })).toThrow(GraphError)
    expect(() => ws.apply(slug, { op: 'addEdge', from: 'goal', to: 'a' })).toThrow(GraphError)
    expect(() => ws.apply(slug, { op: 'addEdge', from: 'a', to: 'b' })).toThrow(/existe déjà/)
    expect([...prerequisitesOf(ws.store.get(slug).edges, 'goal')].sort()).toEqual(['a', 'b', 'c'])
    ws.apply(slug, { op: 'removeNode', concept: 'b' })
    expect(ws.store.get(slug).edges).toEqual([{ from: 'c', to: 'goal' }])
  })

  it('réordonne et supprime les sections', () => {
    ws.apply(slug, { op: 'upsertGroup', title: 'Étapes' })
    ws.apply(slug, { op: 'upsertGroup', title: 'Fondations' })
    ws.apply(slug, { op: 'moveGroup', id: 'fondations', delta: -1 })
    expect(ws.store.get(slug).groups.map((g) => g.id)).toEqual(['fondations', 'etapes'])
    ws.addConcept(slug, { title: 'X', role: 'r', depth: 'utiliser', group: 'etapes' })
    ws.apply(slug, { op: 'removeGroup', id: 'etapes' })
    expect(ws.store.get(slug).nodes[0].group).toBeNull()
  })

  it('signale les modifications manuelles une seule fois', () => {
    ws.apply(slug, { op: 'setGoal', goal: 'Nouvel objectif' })
    expect(ws.consumeManualEdits(slug)).toBe(true)
    expect(ws.consumeManualEdits(slug)).toBe(false)
  })

  it('décrit le graphe pour Claude', () => {
    ws.apply(slug, { op: 'upsertGroup', title: 'Étapes' })
    ws.addConcept(slug, { title: 'PCA', role: 'Sert à P', depth: 'comprendre', group: 'etapes' })
    const text = describeGraph(ws, ws.store.get(slug))
    expect(text).toContain('Objectif (nœud « goal ») : Reproduire Table 2')
    expect(text).toContain('- acp « Analyse en composantes principales » [section etapes ; profondeur comprendre ; déjà vu (validé dans : ancien-projet) ; non acquis]')
  })

  it('construit le préambule de contexte', () => {
    const project = ws.store.get(slug)
    expect(contextPreamble({ project, firstTurn: true, newResources: [], manualEdits: false })).toContain('Objectif actuel : Reproduire Table 2')
    expect(contextPreamble({ project, firstTurn: false, newResources: [], manualEdits: false })).toBeNull()
    expect(contextPreamble({ project, firstTurn: false, newResources: ['resources/a.pdf'], manualEdits: true })).toMatch(
      /Nouvelles ressources ajoutées : resources\/a.pdf\nL'utilisateur a modifié/
    )
  })

  it("donne l'avancement au prof à la réouverture et après des cases cochées", () => {
    ws.addConcept(slug, { title: 'PCA', role: 'r', depth: 'comprendre', group: null })
    ws.addConcept(slug, { title: 'Valeurs propres', role: 'r', depth: 'utiliser', group: null })
    ws.setDone(slug, 'valeurs-propres', true, 'self')
    const project = ws.store.get(slug)
    const reopened = contextPreamble({ project, firstTurn: true, newResources: [], manualEdits: false, resuming: true })!
    expect(reopened).toContain('Avancement : 1 / 2 notions acquises (Valeurs propres).')
    expect(reopened).toContain('rouverte')
    expect(contextPreamble({ project, firstTurn: true, newResources: [], manualEdits: false })).not.toContain('rouverte')
    expect(contextPreamble({ project, firstTurn: false, newResources: [], manualEdits: true })).toContain('Avancement : 1 / 2')
  })
})
