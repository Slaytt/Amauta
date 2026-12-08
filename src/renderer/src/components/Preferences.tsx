import { useEffect, useState } from 'react'
import { DEFAULT_AUTO_COMPACT_WINDOW, EFFORTS, type Effort, type PublicConfig } from '@shared/types'
import { api } from '../lib/api'
import { notify, notifyError } from '../lib/toast'
import { Modal } from './Modal'

const WINDOWS = [
  { value: 100_000, label: '100 k : très concentré, résumés fréquents' },
  { value: 150_000, label: '150 k' },
  { value: 200_000, label: '200 k : recommandé' },
  { value: 300_000, label: '300 k' },
  { value: 500_000, label: '500 k' },
  { value: 1_000_000, label: '1 M : limite du modèle' }
]

const MCP_EXAMPLE = `{
  "mes-outils": {
    "command": "uv",
    "args": ["run", "--directory", "/chemin/vers/mes-outils", "server.py"]
  }
}`

export function Preferences({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [cfg, setCfg] = useState<PublicConfig | null>(null)
  const [brainPath, setBrainPath] = useState('')
  const [projectsPath, setProjectsPath] = useState('')
  const [model, setModel] = useState('')
  const [effort, setEffort] = useState<Effort>('high')
  const [window, setWindow] = useState(DEFAULT_AUTO_COMPACT_WINDOW)
  const [apiKey, setApiKey] = useState('')
  const [mcp, setMcp] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api
      .getConfig()
      .then((c) => {
        setCfg(c)
        setBrainPath(c.brainPath)
        setProjectsPath(c.projectsPath)
        setModel(c.model)
        setEffort(c.effort)
        setWindow(c.autoCompactWindow)
        setMcp(Object.keys(c.mcpServers).length ? JSON.stringify(c.mcpServers, null, 2) : '')
      })
      .catch(notifyError)
  }, [])

  if (!cfg) return null

  const pick = async (current: string, set: (v: string) => void) => {
    const folder = await api.pickFolder(current)
    if (folder) set(folder)
  }

  const save = async () => {
    let mcpServers: Record<string, unknown>
    try {
      mcpServers = mcp.trim() ? JSON.parse(mcp) : {}
    } catch (err) {
      notifyError(`Serveurs MCP : JSON invalide (${err instanceof Error ? err.message : String(err)})`)
      return
    }
    setBusy(true)
    try {
      const next = await api.setConfig({
        brainPath,
        projectsPath,
        model,
        effort,
        autoCompactWindow: window,
        mcpServers,
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {})
      })
      setCfg(next)
      setApiKey('')
      notify('Préférences enregistrées.')
      onSaved()
      onClose()
    } catch (err) {
      notifyError(err)
    } finally {
      setBusy(false)
    }
  }

  const clearKey = async () => {
    try {
      setCfg(await api.setConfig({ apiKey: null }))
      notify('Clé API effacée.')
    } catch (err) {
      notifyError(err)
    }
  }

  return (
    <Modal
      title="Préférences"
      onClose={onClose}
      wide
      footer={
        <>
          <span className="mr-auto text-xs text-ink-faint">Fichier : {cfg.configPath}</span>
          <button className="btn-ghost" onClick={onClose}>
            Annuler
          </button>
          <button className="btn-primary" disabled={busy} onClick={() => void save()}>
            Enregistrer
          </button>
        </>
      }
    >
      <label className="field">
        <span className="field-label">Dossier du cerveau (brainPath)</span>
        <div className="flex gap-2">
          <input className="flex-1" value={brainPath} onChange={(e) => setBrainPath(e.target.value)} />
          <button className="btn-ghost" onClick={() => void pick(brainPath, setBrainPath)}>
            Choisir…
          </button>
        </div>
        <span className="field-help">
          Un fichier .md par concept, avec un champ <code>id</code> dans le frontmatter. Peut être un dossier de ton vault
          Obsidian ou un vault séparé ; les notes sans <code>id</code> sont ignorées.
        </span>
      </label>

      <label className="field">
        <span className="field-label">Dossier des projets</span>
        <div className="flex gap-2">
          <input className="flex-1" value={projectsPath} onChange={(e) => setProjectsPath(e.target.value)} />
          <button className="btn-ghost" onClick={() => void pick(projectsPath, setProjectsPath)}>
            Choisir…
          </button>
        </div>
      </label>

      <div className="grid grid-cols-[1fr_180px] gap-4">
        <label className="field">
          <span className="field-label">Modèle Claude</span>
          <input list="models" value={model} onChange={(e) => setModel(e.target.value)} />
          <datalist id="models">
            <option value="claude-opus-5-5" />
            <option value="claude-sonnet-5-5" />
            <option value="claude-fable-5-2" />
            <option value="claude-haiku-5-5" />
          </datalist>
        </label>
        <label className="field">
          <span className="field-label">Effort</span>
          <select value={effort} onChange={(e) => setEffort(e.target.value as Effort)}>
            {EFFORTS.map((e) => (
              <option key={e} value={e}>
                {e}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="field">
        <span className="field-label">Taille max. d’une conversation</span>
        <select value={window} onChange={(e) => setWindow(Number(e.target.value))}>
          {WINDOWS.some((w) => w.value === window) ? null : <option value={window}>{Math.round(window / 1000)} k</option>}
          {WINDOWS.map((w) => (
            <option key={w.value} value={w.value}>
              {w.label}
            </option>
          ))}
        </select>
        <span className="field-help">
          Quand la conversation approche de cette taille, elle est résumée automatiquement. Une conversation courte reste plus
          précise, plus rapide et coûte moins cher. La jauge en haut du chat montre où tu en es.
        </span>
      </label>

      <label className="field">
        <span className="field-label">Clé API Anthropic</span>
        <div className="flex gap-2">
          <input
            className="flex-1"
            type="password"
            value={apiKey}
            placeholder={cfg.hasApiKey ? '•••••••• (enregistrée, chiffrée dans le trousseau macOS)' : 'sk-ant-…'}
            onChange={(e) => setApiKey(e.target.value)}
          />
          {cfg.hasApiKey && (
            <button className="btn-ghost" onClick={() => void clearKey()}>
              Effacer
            </button>
          )}
        </div>
        <span className="field-help">
          Sans clé enregistrée, l’app utilise la variable d’environnement ANTHROPIC_API_KEY, ou les identifiants déjà
          présents sur cette machine.
        </span>
      </label>

      <label className="field">
        <span className="field-label">Serveurs MCP (outils externes)</span>
        <textarea className="font-mono text-xs" rows={7} value={mcp} placeholder={MCP_EXAMPLE} onChange={(e) => setMcp(e.target.value)} />
        <span className="field-help">
          Même format que le <code>mcpServers</code> de Claude Code : stdio (<code>command</code>, <code>args</code>,{' '}
          <code>env</code>) ou <code>{'{"type": "http", "url": …}'}</code>. Leurs outils sont autorisés d’office.
        </span>
      </label>
    </Modal>
  )
}
