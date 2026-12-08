// Préférences de l'app : `<userData>/config.json`. La clé API éventuelle est
// chiffrée avec le trousseau macOS (safeStorage) avant d'être écrite.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { app, safeStorage } from 'electron'
import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk'
import {
  DEFAULT_AUTO_COMPACT_WINDOW,
  EFFORTS,
  MAX_AUTO_COMPACT_WINDOW,
  MIN_AUTO_COMPACT_WINDOW,
  type ConfigPatch,
  type Effort,
  type PublicConfig
} from '@shared/types'

interface StoredConfig {
  brainPath: string
  projectsPath: string
  model: string
  effort: Effort
  apiKeyEncrypted?: string
  mcpServers: Record<string, McpServerConfig>
  autoCompactWindow: number
}

function clampWindow(n: unknown): number {
  const v = typeof n === 'number' && Number.isFinite(n) ? Math.round(n) : DEFAULT_AUTO_COMPACT_WINDOW
  return Math.min(MAX_AUTO_COMPACT_WINDOW, Math.max(MIN_AUTO_COMPACT_WINDOW, v))
}

export const DEFAULT_MODEL = 'claude-opus-5-5'
export const DEFAULT_EFFORT: Effort = 'high'

function expandHome(p: string): string {
  return p === '~' ? homedir() : p.startsWith('~/') ? join(homedir(), p.slice(2)) : p
}

/** Vérifie la forme des serveurs MCP déclarés (même format que le `.mcp.json` de Claude Code). */
export function validateMcpServers(value: unknown): Record<string, McpServerConfig> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('mcpServers doit être un objet { "nom": { ... } }.')
  }
  for (const [name, server] of Object.entries(value)) {
    if (!/^[A-Za-z0-9_-]+$/.test(name)) throw new Error(`Nom de serveur MCP invalide « ${name} » (lettres, chiffres, - et _).`)
    if (name === 'amauta') throw new Error('Le nom « amauta » est réservé aux outils internes.')
    const s = server as Record<string, unknown>
    if (!s || typeof s !== 'object') throw new Error(`Serveur MCP « ${name} » : configuration invalide.`)
    const type = s.type ?? 'stdio'
    if (type === 'stdio') {
      if (typeof s.command !== 'string' || !s.command) throw new Error(`Serveur MCP « ${name} » : « command » est obligatoire.`)
      if (s.args !== undefined && !(Array.isArray(s.args) && s.args.every((a) => typeof a === 'string'))) {
        throw new Error(`Serveur MCP « ${name} » : « args » doit être une liste de chaînes.`)
      }
    } else if (type === 'http' || type === 'sse') {
      if (typeof s.url !== 'string' || !s.url) throw new Error(`Serveur MCP « ${name} » : « url » est obligatoire.`)
    } else {
      throw new Error(`Serveur MCP « ${name} » : type « ${String(type)} » inconnu (stdio, http ou sse).`)
    }
  }
  return value as Record<string, McpServerConfig>
}

export class ConfigStore {
  readonly file = join(app.getPath('userData'), 'config.json')
  private data: StoredConfig

  constructor() {
    const docs = app.getPath('documents')
    const defaults: StoredConfig = {
      brainPath: join(docs, 'Amauta', 'brain'),
      projectsPath: join(docs, 'Amauta', 'projects'),
      model: DEFAULT_MODEL,
      effort: DEFAULT_EFFORT,
      mcpServers: {},
      autoCompactWindow: DEFAULT_AUTO_COMPACT_WINDOW
    }
    let stored: Partial<StoredConfig> = {}
    if (existsSync(this.file)) {
      try {
        stored = JSON.parse(readFileSync(this.file, 'utf8'))
      } catch (err) {
        console.warn('[config] config.json illisible, valeurs par défaut utilisées :', err)
      }
    }
    let mcpServers: Record<string, McpServerConfig> = {}
    try {
      mcpServers = validateMcpServers(stored.mcpServers ?? {})
    } catch (err) {
      console.warn('[config] mcpServers ignorés :', err)
    }
    this.data = {
      ...defaults,
      ...stored,
      brainPath: resolve(expandHome(stored.brainPath || defaults.brainPath)),
      projectsPath: resolve(expandHome(stored.projectsPath || defaults.projectsPath)),
      model: stored.model?.trim() || DEFAULT_MODEL,
      effort: EFFORTS.includes(stored.effort as Effort) ? (stored.effort as Effort) : DEFAULT_EFFORT,
      mcpServers,
      autoCompactWindow: clampWindow(stored.autoCompactWindow)
    }
    if (!existsSync(this.file)) this.save()
  }

  get(): Readonly<StoredConfig> {
    return this.data
  }

  public(): PublicConfig {
    return {
      brainPath: this.data.brainPath,
      projectsPath: this.data.projectsPath,
      model: this.data.model,
      effort: this.data.effort,
      hasApiKey: !!this.data.apiKeyEncrypted,
      mcpServers: this.data.mcpServers as Record<string, unknown>,
      autoCompactWindow: this.data.autoCompactWindow,
      configPath: this.file
    }
  }

  apiKey(): string | null {
    if (!this.data.apiKeyEncrypted) return null
    try {
      return safeStorage.decryptString(Buffer.from(this.data.apiKeyEncrypted, 'base64'))
    } catch (err) {
      console.warn('[config] clé API illisible :', err)
      return null
    }
  }

  update(patch: ConfigPatch): { brainChanged: boolean; projectsChanged: boolean } {
    const next = { ...this.data }
    if (patch.brainPath !== undefined) next.brainPath = resolve(expandHome(patch.brainPath.trim()))
    if (patch.projectsPath !== undefined) next.projectsPath = resolve(expandHome(patch.projectsPath.trim()))
    if (patch.model !== undefined) next.model = patch.model.trim() || DEFAULT_MODEL
    if (patch.effort !== undefined) {
      if (!EFFORTS.includes(patch.effort)) throw new Error(`Effort inconnu : ${patch.effort}`)
      next.effort = patch.effort
    }
    if (patch.mcpServers !== undefined) next.mcpServers = validateMcpServers(patch.mcpServers)
    if (patch.autoCompactWindow !== undefined) next.autoCompactWindow = clampWindow(patch.autoCompactWindow)
    if (patch.apiKey === null) delete next.apiKeyEncrypted
    else if (patch.apiKey !== undefined && patch.apiKey.trim()) {
      if (!safeStorage.isEncryptionAvailable()) throw new Error('Chiffrement indisponible : impossible d’enregistrer la clé.')
      next.apiKeyEncrypted = safeStorage.encryptString(patch.apiKey.trim()).toString('base64')
    }
    const brainChanged = next.brainPath !== this.data.brainPath
    const projectsChanged = next.projectsPath !== this.data.projectsPath
    this.data = next
    this.save()
    return { brainChanged, projectsChanged }
  }

  private save(): void {
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(this.file, JSON.stringify(this.data, null, 2), 'utf8')
  }
}
