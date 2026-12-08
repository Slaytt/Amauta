// Types partagés entre le main process, le preload et le renderer.

export const DEPTHS = [
  'coder',
  'calculer',
  'comprendre',
  'utiliser',
  'intuition',
  'vocabulaire',
  'boite-noire'
] as const

export type Depth = (typeof DEPTHS)[number]

export const DEPTH_HINTS: Record<Depth, string> = {
  coder: "savoir l'implémenter",
  calculer: 'savoir faire le calcul à la main',
  comprendre: 'comprendre pourquoi ça marche',
  utiliser: 'savoir s’en servir, l’appliquer',
  intuition: 'en avoir une idée intuitive',
  vocabulaire: 'connaître le mot et sa définition',
  'boite-noire': 'savoir ce que ça fait, sans savoir comment'
}

export function isDepth(value: unknown): value is Depth {
  return typeof value === 'string' && (DEPTHS as readonly string[]).includes(value)
}

export type ValidatedBy = 'self' | 'prof'

/** Id réservé du nœud spécial « objectif », en haut du graphe. */
export const GOAL_ID = 'goal'

// ---------------------------------------------------------------- cerveau

export interface Validation {
  date: string
  depth: string
  by: ValidatedBy
  project: string
  /** Cadre de l'apprentissage : projet, objectif, rôle de la notion dans ce projet. */
  context?: string
  /** Validation par le prof : ce que l'utilisateur a démontré. */
  evidence?: string
}

export interface BrainConcept {
  id: string
  title: string
  aliases: string[]
  validations: Validation[]
  body: string
  path: string
}

export interface BrainConceptSummary {
  id: string
  title: string
  aliases: string[]
  validationCount: number
  lastValidation: Validation | null
}

// ---------------------------------------------------------------- projet

export interface ProjectGroup {
  id: string
  title: string
}

export interface ProjectNode {
  /** Id du concept global (fichier du cerveau). */
  concept: string
  /** Titre local, utilisé tant que le concept n'existe pas encore dans le cerveau. */
  title?: string
  /** Alias locaux, recopiés dans le cerveau à la première validation. */
  aliases?: string[]
  /** À quoi sert le concept DANS CE PROJET. */
  role: string
  depth: Depth
  group: string | null
  done: boolean
  validatedBy: ValidatedBy | null
}

export interface ProjectEdge {
  /** Prérequis. */
  from: string
  /** Dépendant (un nœud, ou GOAL_ID). */
  to: string
}

export interface Project {
  id: string
  title: string
  goal: string
  resources: string[]
  groups: ProjectGroup[]
  nodes: ProjectNode[]
  edges: ProjectEdge[]
}

export interface NodeView extends ProjectNode {
  displayTitle: string
  /** Le concept a un fichier dans le cerveau. */
  inBrain: boolean
  /** Connu globalement en dehors de ce projet → badge « déjà vu ». */
  dejaVu: boolean
  /** Projets (autres que celui-ci) où le concept a été validé. */
  knownFrom: string[]
}

export interface ProjectView {
  project: Project
  nodes: NodeView[]
  dir: string
  acquired: number
  total: number
}

export interface ProjectSummary {
  id: string
  title: string
  goal: string
  total: number
  acquired: number
  updatedAt: number
}

export interface NewNodeInput {
  title: string
  id?: string
  role: string
  depth: Depth
  group: string | null
}

export interface NodePatch {
  title?: string
  role?: string
  depth?: Depth
  group?: string | null
}

export type GraphOp =
  | { op: 'setGoal'; goal: string }
  | { op: 'upsertGroup'; id?: string; title: string; position?: number }
  | { op: 'removeGroup'; id: string }
  | { op: 'moveGroup'; id: string; delta: number }
  | ({ op: 'addNode' } & NewNodeInput)
  | { op: 'updateNode'; concept: string; patch: NodePatch }
  | { op: 'removeNode'; concept: string }
  | { op: 'addEdge'; from: string; to: string }
  | { op: 'removeEdge'; from: string; to: string }
  | { op: 'setDone'; concept: string; done: boolean }

export interface AddResourcesResult {
  added: string[]
  rejected: string[]
}

// ---------------------------------------------------------------- chat

export type ChatItem =
  /** images : fichiers de `<projet>/attachments/`. */
  | { kind: 'user'; id: string; text: string; images?: string[]; ts: number }
  | { kind: 'assistant'; id: string; text: string; ts: number }
  | {
      kind: 'tool'
      id: string
      name: string
      label: string
      status: 'running' | 'ok' | 'error'
      error?: string
      ts: number
    }
  | { kind: 'info'; id: string; text: string; ts: number }
  /** Figure interactive (outil show_figure), fichier dans `<projet>/figures/`. */
  | { kind: 'figure'; id: string; title: string; file: string; ts: number }
  | { kind: 'error'; id: string; text: string; ts: number }

/** Taille de la conversation vue par Claude (tokens), pour la jauge du chat. */
export interface ChatContext {
  tokens: number
  /** Fenêtre de conversation configurée (autoCompactWindow). */
  window: number
  /** Seuil du résumé automatique, s'il est connu. */
  threshold: number | null
}

/** Image jointe à un message, déjà mise à la bonne taille par le renderer. */
export interface ImageUpload {
  name: string
  data: Uint8Array
}

export interface ChatState {
  items: ChatItem[]
  busy: boolean
  draft: string
  context: ChatContext | null
}

/**
 * Fil de conversation d'un projet : le fil principal, ou l'aparté (question
 * rapide à côté, qui part de la conversation principale sans y revenir).
 */
export type ChatThread = 'main' | 'aside'

export type ChatEvent = { slug: string; thread: ChatThread } & (
  | { type: 'upsert'; item: ChatItem }
  | { type: 'draft'; text: string }
  | { type: 'status'; busy: boolean }
  | { type: 'context'; context: ChatContext | null }
  /** Ce que le prof est en train de préparer (avant que l'appel d'outil soit complet). */
  | { type: 'activity'; text: string | null }
)

// ---------------------------------------------------------------- config

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export const EFFORTS: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max']

export interface PublicConfig {
  brainPath: string
  projectsPath: string
  model: string
  effort: Effort
  hasApiKey: boolean
  mcpServers: Record<string, unknown>
  /** Taille max. d'une conversation avant résumé automatique (tokens). */
  autoCompactWindow: number
  configPath: string
}

export const DEFAULT_AUTO_COMPACT_WINDOW = 200_000
export const MIN_AUTO_COMPACT_WINDOW = 100_000
export const MAX_AUTO_COMPACT_WINDOW = 1_000_000

export interface ConfigPatch {
  brainPath?: string
  projectsPath?: string
  model?: string
  effort?: Effort
  /** null = effacer la clé enregistrée. */
  apiKey?: string | null
  mcpServers?: Record<string, unknown>
  autoCompactWindow?: number
}

// ---------------------------------------------------------------- API du preload

export interface AmautaApi {
  getConfig(): Promise<PublicConfig>
  setConfig(patch: ConfigPatch): Promise<PublicConfig>
  pickFolder(defaultPath?: string): Promise<string | null>

  listProjects(): Promise<ProjectSummary[]>
  createProject(input: { title: string; goal: string }): Promise<ProjectSummary>
  openProject(slug: string): Promise<ProjectView>
  revealProject(slug: string): Promise<void>

  addResources(slug: string, paths: string[]): Promise<AddResourcesResult>
  pickResources(slug: string): Promise<AddResourcesResult>
  openResource(slug: string, relPath: string): Promise<void>
  getPathForFile(file: File): string

  graph(slug: string, op: GraphOp): Promise<ProjectView>

  chatState(slug: string, thread?: ChatThread): Promise<ChatState>
  chatSend(slug: string, text: string, thread?: ChatThread, images?: ImageUpload[]): Promise<void>
  chatStop(slug: string, thread?: ChatThread): Promise<void>
  /** Efface l'aparté : la prochaine question repartira de la conversation principale à jour. */
  asideReset(slug: string): Promise<void>
  /** Résume la conversation (/compact) pour libérer du contexte. */
  chatCompact(slug: string): Promise<void>
  /** Repart d'une nouvelle session Claude ; le graphe et l'historique affiché sont conservés. */
  chatNewConversation(slug: string): Promise<void>

  onProjectChanged(cb: (view: ProjectView) => void): () => void
  onChatEvent(cb: (event: ChatEvent) => void): () => void
}
