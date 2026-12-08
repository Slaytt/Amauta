import { describe, expect, it } from 'vitest'
import { asidePreamble } from '../src/main/agent/prompt'
import type { Project } from '../src/shared/types'

const project = {
  id: 'p',
  title: 'Cohomologie',
  goal: 'Comprendre le cobord',
  resources: ['resources/cours.pdf'],
  nodes: [{ concept: 'faisceau', title: 'Faisceau', done: true }],
  edges: [],
  groups: []
} as unknown as Project

describe('aparté', () => {
  it('copie de la session : consignes et avancement, sans recopier le dernier message', () => {
    const text = asidePreamble({ project, forked: true, lastMessage: 'Soit $P_t$ le préfaisceau…' })
    expect(text).toMatch(/^<contexte_app>\nAparté/)
    expect(text).toContain('lecture seule')
    expect(text).toContain('1 / 1 notions acquises')
    expect(text).not.toContain('P_t')
  })

  it('sans copie : objectif, ressources et dernier message du prof', () => {
    const text = asidePreamble({ project, forked: false, lastMessage: 'Soit $P_t$ le préfaisceau…' })
    expect(text).toContain("Tu n'as pas l'historique")
    expect(text).toContain('Comprendre le cobord')
    expect(text).toContain('<dernier_message>\nSoit $P_t$ le préfaisceau…\n</dernier_message>')
  })
})
