import type { ReactNode } from 'react'

/** Barre de titre (zone de déplacement de la fenêtre, feux macOS à gauche). */
export function TopBar({ children, right, onPreferences }: { children?: ReactNode; right?: ReactNode; onPreferences: () => void }) {
  return (
    <header className="topbar">
      <span className="brand">Amauta</span>
      <div className="topbar-main">{children}</div>
      <div className="topbar-right">
        {right}
        <button className="btn-ghost btn-sm" onClick={onPreferences}>
          Préférences
        </button>
      </div>
    </header>
  )
}
