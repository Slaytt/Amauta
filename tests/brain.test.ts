import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Brain } from '../src/main/brain/brain'
import { appendValidation, createConceptNote, parseConcept } from '../src/main/brain/frontmatter'

const ACP = `---
id: acp
title: Analyse en composantes principales
aliases: [ACP, PCA]
# commentaire conservé
validations:            # historique, ajout seulement
  - date: 2026-11-02
    depth: comprendre
    by: self
    project: sheaf-paper
---
Notes libres, avec $\\Sigma = U \\Lambda U^T$.
`

describe('frontmatter', () => {
  it('lit un concept', () => {
    const c = parseConcept(ACP, '/x/acp.md')!
    expect(c.id).toBe('acp')
    expect(c.title).toBe('Analyse en composantes principales')
    expect(c.aliases).toEqual(['ACP', 'PCA'])
    expect(c.validations).toEqual([{ date: '2026-11-02', depth: 'comprendre', by: 'self', project: 'sheaf-paper' }])
    expect(c.body).toContain('Notes libres')
  })

  it("ignore les notes sans id ou sans frontmatter", () => {
    expect(parseConcept('# Juste une note\n', '/x/a.md')).toBeNull()
    expect(parseConcept('---\ntitle: Sans id\n---\ntexte', '/x/a.md')).toBeNull()
  })

  it("ajoute une validation sans toucher au reste du fichier", () => {
    const out = appendValidation(ACP, { date: '2026-12-02', depth: 'calculer', by: 'prof', project: 'autre' })
    expect(out).toContain('# commentaire conservé')
    expect(out).toContain('aliases: [ ACP, PCA ]')
    expect(out.endsWith('Notes libres, avec $\\Sigma = U \\Lambda U^T$.\n')).toBe(true)
    const c = parseConcept(out, '/x/acp.md')!
    expect(c.validations).toHaveLength(2)
    expect(c.validations[1]).toEqual({ date: '2026-12-02', depth: 'calculer', by: 'prof', project: 'autre' })
    // Date écrite telle quelle (pas de guillemets), comme dans le format attendu.
    expect(out).toContain('date: 2026-12-02')
  })

  it('relit le cadre et la preuve d’une validation', () => {
    const v = { date: '2026-12-03', depth: 'calculer', by: 'prof' as const, project: 'p', context: 'projet « P » ; rôle : r', evidence: 'A dérivé $\\hat\\beta_\\lambda$ : « ok ».' }
    expect(parseConcept(appendValidation(ACP, v), '/x/acp.md')!.validations[1]).toEqual(v)
  })

  it('crée une liste de validations quand elle est absente ou vide', () => {
    const v = { date: '2026-12-02', depth: 'intuition', by: 'self' as const, project: 'p' }
    for (const text of ['---\nid: x\ntitle: X\n---\ncorps', '---\nid: x\nvalidations: []\n---\ncorps']) {
      const out = appendValidation(text, v)
      expect(parseConcept(out, '/x.md')!.validations).toEqual([v])
      expect(out.endsWith('---\ncorps')).toBe(true)
    }
  })

  it('crée une note concept', () => {
    const text = createConceptNote({
      id: 'acp',
      title: 'Analyse en composantes principales',
      aliases: ['ACP'],
      validations: [{ date: '2026-12-02', depth: 'comprendre', by: 'self', project: 'p' }]
    })
    expect(text).toMatch(/^---\nid: acp\ntitle: Analyse en composantes principales\naliases: \[ ACP \]\nvalidations:\n {2}- date: 2026-12-02/)
    expect(parseConcept(text, '/x.md')!.validations).toHaveLength(1)
  })
})

describe('Brain', () => {
  let root: string
  let brain: Brain

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'amauta-brain-'))
    writeFileSync(join(root, 'acp.md'), ACP)
    mkdirSync(join(root, 'maths'))
    writeFileSync(join(root, 'maths', 'Valeurs propres.md'), '---\nid: valeurs-propres\ntitle: Valeurs propres\naliases: eigenvalues\n---\n')
    writeFileSync(join(root, 'journal.md'), '# Note sans frontmatter\n')
    mkdirSync(join(root, '.obsidian'))
    writeFileSync(join(root, '.obsidian', 'cache.md'), '---\nid: cache\n---\n')
    brain = new Brain()
    brain.setRoot(root)
  })

  afterEach(() => {
    brain.close()
    rmSync(root, { recursive: true, force: true })
  })

  it("indexe les concepts et ignore le reste", () => {
    expect(brain.count()).toBe(2)
    expect(brain.get('valeurs-propres')?.aliases).toEqual(['eigenvalues'])
    expect(brain.get('cache')).toBeNull()
  })

  it('retrouve un concept par id, titre ou alias, sans tenir compte de la casse ni des accents', () => {
    expect(brain.findExact(['pca'])?.id).toBe('acp')
    expect(brain.findExact(['analyse-en-composantes-principales'])?.id).toBe('acp')
    expect(brain.findExact(['Eigenvalues'])?.id).toBe('valeurs-propres')
    expect(brain.findExact(['inconnu'])).toBeNull()
  })

  it('cherche en plein texte', () => {
    expect(brain.search('composantes').map((c) => c.id)).toEqual(['acp'])
    expect(brain.search('propre').map((c) => c.id)).toEqual(['valeurs-propres'])
    expect(brain.search('PCA')[0]).toMatchObject({ id: 'acp', validationCount: 1 })
    expect(brain.search('???')).toEqual([])
  })

  it('ajoute une validation à un concept existant', () => {
    brain.addValidation('acp', { title: 'ignoré', aliases: [] }, { date: '2026-12-02', depth: 'calculer', by: 'self', project: 'p2' })
    expect(brain.get('acp')!.validations).toHaveLength(2)
    expect(readFileSync(join(root, 'acp.md'), 'utf8')).toContain('project: p2')
  })

  it('crée le fichier concept à la première validation', () => {
    const c = brain.addValidation(
      'projection-p',
      { title: 'Projection $P$', aliases: ['P'] },
      { date: '2026-12-02', depth: 'comprendre', by: 'prof', project: 'p' }
    )
    expect(c.path).toBe(join(root, 'projection-p.md'))
    expect(brain.get('projection-p')!.title).toBe('Projection $P$')
    expect(brain.findExact(['p'])?.id).toBe('projection-p')
  })

  it('suit les fichiers modifiés sur disque (watcher)', async () => {
    writeFileSync(join(root, 'faisceau.md'), '---\nid: faisceau\ntitle: Faisceau\n---\n')
    // fs.watch + debounce : on attend le résultat plutôt qu'une durée fixe (machine chargée).
    await vi.waitFor(() => expect(brain.get('faisceau')?.title).toBe('Faisceau'), { timeout: 5000, interval: 50 })
    rmSync(join(root, 'faisceau.md'))
    await vi.waitFor(() => expect(brain.get('faisceau')).toBeNull(), { timeout: 5000, interval: 50 })
  })
})
