import { useCallback, useState } from 'react'
import { Home } from './components/Home'
import { Preferences } from './components/Preferences'
import { ProjectScreen } from './components/ProjectScreen'
import { cn } from './lib/cn'
import { dismiss, useToasts } from './lib/toast'

type Route = { name: 'home' } | { name: 'project'; slug: string }

export function App() {
  const [route, setRoute] = useState<Route>({ name: 'home' })
  const [prefsOpen, setPrefsOpen] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)
  const toasts = useToasts()

  const goHome = useCallback(() => setRoute({ name: 'home' }), [])
  const openPrefs = useCallback(() => setPrefsOpen(true), [])

  return (
    <div className="h-full">
      {route.name === 'home' ? (
        <Home onOpen={(slug) => setRoute({ name: 'project', slug })} onPreferences={openPrefs} refreshKey={refreshKey} />
      ) : (
        <ProjectScreen key={`${route.slug}:${refreshKey}`} slug={route.slug} onHome={goHome} onPreferences={openPrefs} />
      )}

      {prefsOpen && (
        <Preferences
          onClose={() => setPrefsOpen(false)}
          onSaved={() => {
            // Le dossier des projets a pu changer : on revient à la liste.
            setRefreshKey((k) => k + 1)
            setRoute({ name: 'home' })
          }}
        />
      )}

      <div className="toasts">
        {toasts.map((t) => (
          <button key={t.id} className={cn('toast', t.tone === 'error' && 'toast-error')} onClick={() => dismiss(t.id)}>
            {t.text}
          </button>
        ))}
      </div>
    </div>
  )
}
