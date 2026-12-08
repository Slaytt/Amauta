import { useEffect, useState } from 'react'
import type { ProjectSummary } from '@shared/types'
import { api } from '../lib/api'
import { notifyError } from '../lib/toast'
import { InlineMarkdown } from './Markdown'
import { TopBar } from './TopBar'

export function Home({ onOpen, onPreferences, refreshKey }: { onOpen: (slug: string) => void; onPreferences: () => void; refreshKey: number }) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null)
  const [title, setTitle] = useState('')
  const [goal, setGoal] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api.listProjects().then(setProjects).catch(notifyError)
  }, [refreshKey])

  const create = async () => {
    if (!title.trim() || busy) return
    setBusy(true)
    try {
      const p = await api.createProject({ title, goal })
      onOpen(p.id)
    } catch (err) {
      notifyError(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex h-full flex-col">
      <TopBar onPreferences={onPreferences} />
      <main className="home">
        <section className="home-intro">
          <h1>Que veux-tu apprendre&nbsp;?</h1>
          <p>
            Un projet, c’est un sujet : un article, un cours, un chapitre. Tu y déposes tes ressources, et le prof construit
            avec toi le graphe des notions à apprendre et de leurs dépendances, en partant de ce que tu sais déjà.
          </p>
          <form
            className="new-project"
            onSubmit={(e) => {
              e.preventDefault()
              void create()
            }}
          >
            <input autoFocus value={title} placeholder="Titre : « Paper faisceaux — interprétabilité »" onChange={(e) => setTitle(e.target.value)} />
            <input value={goal} placeholder="Objectif : « Reproduire la Table 2 : rappel top-1 »" onChange={(e) => setGoal(e.target.value)} />
            <button className="btn-primary" disabled={!title.trim() || busy}>
              Créer le projet
            </button>
          </form>
        </section>

        <section className="home-list">
          <h2>Projets</h2>
          {projects === null ? null : projects.length === 0 ? (
            <p className="text-ink-faint">Aucun projet pour l’instant.</p>
          ) : (
            <ul>
              {projects.map((p) => (
                <li key={p.id}>
                  <button className="project-row" onClick={() => onOpen(p.id)}>
                    <span className="project-row-title">
                      <InlineMarkdown text={p.title} />
                    </span>
                    <span className="project-row-goal">{p.goal ? <InlineMarkdown text={p.goal} /> : 'Objectif à définir'}</span>
                    <span className="project-row-progress">
                      <span className="progress">
                        <span style={{ width: `${p.total ? (100 * p.acquired) / p.total : 0}%` }} />
                      </span>
                      {p.acquired} / {p.total}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  )
}
