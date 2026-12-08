// Conversation avec Claude, un fil par projet. Chaque message de l'utilisateur
// lance un `query()` du Claude Agent SDK qui reprend la session du projet
// (`resume`). Les messages du SDK sont convertis en éléments de chat et
// streamés vers le renderer ; la transcription affichée est enregistrée dans
// `<projet>/chat.json`.
//
// L'aparté est un second fil, pour une question rapide à côté : sa première
// question duplique la session principale (`forkSession`), il voit donc toute
// la conversation, mais rien de ce qui s'y dit ne revient dans le fil
// principal. Il est enregistré dans `<projet>/aside.json`.

import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { basename, join, resolve, sep } from 'node:path'
import { query, type McpServerConfig, type Options, type PermissionResult, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { ChatContext, ChatEvent, ChatItem, ChatState, ChatThread, Effort, ImageUpload } from '@shared/types'
import { saveImages, type SavedImage } from '../attachments'
import { log } from '../log'
import type { Workspace } from '../workspace'
import { asidePreamble, contextPreamble, systemPrompt } from './prompt'
import { createInternalServer, INTERNAL_SERVER } from './tools'

export const CHAT_FILE = 'chat.json'
export const ASIDE_FILE = 'aside.json'
const FILES: Record<ChatThread, string> = { main: CHAT_FILE, aside: ASIDE_FILE }

/** Outils internes permis dans un aparté : il ne touche pas au graphe. */
const ASIDE_TOOLS = ['get_graph', 'search_brain', 'get_concept', 'show_figure']

/** Outils intégrés de Claude Code laissés disponibles : lecture seule. */
const BUILTIN_TOOLS = ['Read', 'Glob', 'Grep']

export interface AgentSettings {
  model: string
  effort: Effort
  apiKey: string | null
  mcpServers: Record<string, McpServerConfig>
  /** Taille max. de la conversation : au-delà, Claude Code la résume automatiquement. */
  autoCompactWindow: number
  /** Chemin du binaire Claude Code (app packagée uniquement). */
  executablePath?: string
}

interface ChatSession {
  slug: string
  thread: ChatThread
  items: ChatItem[]
  sessionId: string | null
  busy: boolean
  draft: string
  abort: AbortController | null
  /** Aucun message envoyé depuis le lancement de l'app. */
  firstTurn: boolean
  knownResources: string[]
  saveTimer: NodeJS.Timeout | null
  /** Taille de la conversation lors de la dernière réponse. */
  context: ChatContext | null
  /** Aparté : dernier élément du fil principal quand il en a été copié. */
  basedOn: string | null
}

const kTokens = (n: number) => (n >= 10_000 ? `${Math.round(n / 1000)} k` : n >= 1000 ? `${(n / 1000).toFixed(1).replace('.', ',')} k` : String(n))

interface TurnProgress {
  output: boolean
  error: string | null
  fatal: boolean
}

class TurnError extends Error {
  constructor(
    message: string,
    readonly fatal: boolean
  ) {
    super(message)
  }
}

const ASSISTANT_ERRORS: Record<string, string> = {
  authentication_failed:
    "Authentification refusée par l'API Claude. Renseigne une clé API Anthropic dans les Préférences, ou vérifie celle qui est enregistrée.",
  oauth_org_not_allowed: "Ce compte n'est pas autorisé à utiliser l'API : renseigne une clé API dans les Préférences.",
  billing_error: 'Problème de facturation sur le compte Anthropic.',
  account_on_hold: 'Le compte Anthropic est suspendu.',
  rate_limit: 'Limite de requêtes atteinte : réessaie dans un moment.',
  overloaded: 'Le service Claude est surchargé : réessaie dans un moment.',
  model_not_found: 'Modèle introuvable : vérifie le nom du modèle dans les Préférences.',
  invalid_request: "Requête refusée par l'API Claude.",
  max_output_tokens: 'Réponse tronquée : limite de longueur atteinte.',
  server_error: 'Erreur du serveur Claude : réessaie.'
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v)
}

/** Libellé court et lisible d'un appel d'outil, affiché dans le chat. */
export function toolLabel(name: string, input: Record<string, unknown>): string {
  const prefix = `mcp__${INTERNAL_SERVER}__`
  const short = name.startsWith(prefix) ? name.slice(prefix.length) : name
  switch (short) {
    case 'add_concept':
      return `Ajout de « ${str(input.title) || str(input.id)} »`
    case 'update_node':
      return input.done === true ? `Validation de ${str(input.concept)}` : `Modification de ${str(input.concept)}`
    case 'remove_node':
      return `Suppression de ${str(input.concept)}`
    case 'add_edge':
      return `Lien ${str(input.from)} → ${str(input.to)}`
    case 'remove_edge':
      return `Lien retiré ${str(input.from)} → ${str(input.to)}`
    case 'set_goal':
      return 'Objectif défini'
    case 'upsert_group':
      return `Section « ${str(input.title)} »`
    case 'remove_group':
      return `Section ${str(input.id)} supprimée`
    case 'search_brain':
      return `Cerveau : « ${str(input.query)} »`
    case 'get_concept':
      return `Cerveau : ${str(input.id)}`
    case 'get_graph':
      return 'Lecture du graphe'
    case 'show_figure':
      return `Figure « ${str(input.title)} »`
    case 'Read':
      return `Lecture de ${basename(str(input.file_path))}${input.pages ? ` (p. ${str(input.pages)})` : ''}`
    case 'Glob':
      return `Fichiers : ${str(input.pattern)}`
    case 'Grep':
      return `Recherche « ${str(input.pattern)} »`
    default: {
      if (name.startsWith('mcp__')) {
        const [, server, tool] = name.split('__')
        return `${server} · ${tool}`
      }
      return name
    }
  }
}

/**
 * Message avec images (mode d'entrée en flux du SDK) : les images d'abord,
 * numérotées s'il y en a plusieurs, puis le texte.
 */
async function* withImages(images: SavedImage[], text: string): AsyncGenerator<SDKUserMessage> {
  type Block = { type: 'text'; text: string } | { type: 'image'; source: { type: 'base64'; media_type: SavedImage['mediaType']; data: string } }
  const content: Block[] = []
  images.forEach((image, i) => {
    if (images.length > 1) content.push({ type: 'text', text: `Image ${i + 1} :` })
    content.push({ type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.base64 } })
  })
  if (text) content.push({ type: 'text', text })
  yield { type: 'user', message: { role: 'user', content: content as SDKUserMessage['message']['content'] }, parent_tool_use_id: null }
}

const key = (slug: string, thread: ChatThread) => (thread === 'main' ? slug : `${slug}\u0000${thread}`)

/** Dernier message du prof dans un fil (pour un aparté qui ne peut pas copier la session). */
function lastAssistantText(s: ChatSession): string | null {
  for (let i = s.items.length - 1; i >= 0; i--) {
    const item = s.items[i]
    if (item.kind === 'assistant') return item.text
  }
  return null
}

function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((b) => (b && typeof b === 'object' && 'text' in b ? str((b as { text: unknown }).text) : ''))
      .join('\n')
  }
  return ''
}

export class AgentService {
  private sessions = new Map<string, ChatSession>()

  constructor(
    private ws: Workspace,
    private settings: () => AgentSettings,
    private emit: (event: ChatEvent) => void
  ) {}

  state(slug: string, thread: ChatThread = 'main'): ChatState {
    const s = this.session(slug, thread)
    return { items: s.items, busy: s.busy, draft: s.draft, context: s.context }
  }

  /** Résume la conversation (commande /compact de Claude Code) pour libérer du contexte. */
  compact(slug: string): void {
    const s = this.session(slug)
    if (s.busy) throw new Error('Attends la fin de la réponse en cours.')
    if (!s.sessionId) throw new Error('Il n’y a pas encore de conversation à résumer.')
    void this.run(s, '/compact', { command: true })
  }

  /**
   * Nouvelle session Claude. L'historique reste affiché ; le prof repart du
   * graphe et de l'avancement (fichiers du projet), sans le fil des échanges.
   */
  newConversation(slug: string): void {
    const s = this.session(slug)
    if (s.busy) throw new Error('Attends la fin de la réponse en cours.')
    s.sessionId = null
    s.firstTurn = true
    this.setContext(s, null)
    this.push(s, {
      kind: 'info',
      id: randomUUID(),
      text: 'Nouvelle conversation : le prof repart du graphe et de ton avancement, sans le fil des échanges ci-dessus.',
      ts: Date.now()
    })
    this.save(s, true)
  }

  send(slug: string, text: string, thread: ChatThread = 'main', uploads: ImageUpload[] = []): void {
    const s = this.session(slug, thread)
    if (s.busy) throw new Error('Claude est déjà en train de répondre.')
    const trimmed = text.trim()
    if (!trimmed && !uploads.length) return
    const images = saveImages(this.ws.store.dir(slug), uploads)
    void this.run(s, trimmed, { images })
  }

  stop(slug: string, thread: ChatThread = 'main'): void {
    this.sessions.get(key(slug, thread))?.abort?.abort()
  }

  /** Efface l'aparté : la prochaine question repartira du fil principal tel qu'il est. */
  resetAside(slug: string): void {
    const s = this.session(slug, 'aside')
    if (s.busy) throw new Error('Attends la fin de la réponse en cours.')
    s.items = []
    s.sessionId = null
    s.basedOn = null
    s.context = null
    this.save(s, true)
  }

  stopAll(): void {
    for (const s of this.sessions.values()) s.abort?.abort()
  }

  /** Oublie les sessions en mémoire (changement de dossier des projets). */
  reset(): void {
    this.stopAll()
    this.sessions.clear()
  }

  // ------------------------------------------------------------ session et persistance

  private session(slug: string, thread: ChatThread = 'main'): ChatSession {
    const existing = this.sessions.get(key(slug, thread))
    if (existing) return existing
    let items: ChatItem[] = []
    let sessionId: string | null = null
    let context: ChatContext | null = null
    let basedOn: string | null = null
    try {
      const data = JSON.parse(readFileSync(join(this.ws.store.dir(slug), FILES[thread]), 'utf8'))
      if (Array.isArray(data.items)) items = data.items
      if (typeof data.sessionId === 'string') sessionId = data.sessionId
      if (data.context && typeof data.context.tokens === 'number') context = data.context
      if (typeof data.basedOn === 'string') basedOn = data.basedOn
    } catch {
      // pas encore de conversation
    }
    for (const item of items) {
      if (item.kind === 'tool' && item.status === 'running') item.status = 'error'
    }
    const s: ChatSession = {
      slug,
      thread,
      items,
      sessionId,
      busy: false,
      draft: '',
      abort: null,
      firstTurn: true,
      knownResources: [...this.ws.store.get(slug).resources],
      saveTimer: null,
      context,
      basedOn
    }
    this.sessions.set(key(slug, thread), s)
    return s
  }

  private save(s: ChatSession, now = false): void {
    if (s.saveTimer) clearTimeout(s.saveTimer)
    s.saveTimer = null
    const write = () => {
      s.saveTimer = null
      try {
        const file = join(this.ws.store.dir(s.slug), FILES[s.thread])
        const data = { version: 1, sessionId: s.sessionId, context: s.context, ...(s.thread === 'aside' ? { basedOn: s.basedOn } : {}), items: s.items }
        writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 1), 'utf8')
        renameSync(`${file}.tmp`, file)
      } catch (err) {
        console.warn(`[chat] ${s.slug} : enregistrement impossible`, err)
      }
    }
    if (now) write()
    else s.saveTimer = setTimeout(write, 400)
  }

  private push(s: ChatSession, item: ChatItem): void {
    s.items.push(item)
    this.emit({ slug: s.slug, thread: s.thread, type: 'upsert', item })
    this.save(s)
  }

  private update(s: ChatSession, item: ChatItem): void {
    this.emit({ slug: s.slug, thread: s.thread, type: 'upsert', item })
    this.save(s)
  }

  private setContext(s: ChatSession, context: ChatContext | null): void {
    s.context = context
    this.emit({ slug: s.slug, thread: s.thread, type: 'context', context })
    this.save(s)
  }

  private setDraft(s: ChatSession, text: string): void {
    s.draft = text
    this.emit({ slug: s.slug, thread: s.thread, type: 'draft', text })
  }

  /**
   * Si le fil principal a avancé depuis la copie, l'aparté repart d'une copie
   * à jour (sauf pendant une réponse du fil principal, dont la session est en
   * cours d'écriture). Ses messages restent affichés.
   */
  private refreshAside(s: ChatSession, main: ChatSession): void {
    if (!s.sessionId || main.busy || !main.sessionId) return
    const last = main.items.at(-1)?.id ?? null
    if (last === s.basedOn) return
    s.sessionId = null
    s.firstTurn = true
    this.push(s, {
      kind: 'info',
      id: randomUUID(),
      text: 'Le fil principal a avancé : cet aparté repart de la conversation à jour.',
      ts: Date.now()
    })
  }

  // ------------------------------------------------------------ un tour de conversation

  private async run(s: ChatSession, text: string, { command = false, images = [] as SavedImage[] } = {}): Promise<void> {
    s.busy = true
    this.emit({ slug: s.slug, thread: s.thread, type: 'status', busy: true })
    const aside = s.thread === 'aside'
    const main = aside ? this.session(s.slug) : s
    if (aside) this.refreshAside(s, main)
    if (command) this.push(s, { kind: 'info', id: randomUUID(), text: 'Résumé de la conversation en cours…', ts: Date.now() })
    else
      this.push(s, {
        kind: 'user',
        id: randomUUID(),
        text,
        ...(images.length ? { images: images.map((i) => i.file) } : {}),
        ts: Date.now()
      })

    const project = this.ws.store.get(s.slug)
    const newResources = project.resources.filter((r) => !s.knownResources.includes(r))
    s.knownResources = [...project.resources]
    // L'aparté ne consomme pas les signalements destinés au fil principal.
    const manualEdits = aside ? false : this.ws.consumeManualEdits(s.slug)
    // Un aparté ne reçoit ses consignes qu'en démarrant (copie ou nouvelle session).
    let firstTurn = aside ? !s.sessionId : s.firstTurn || !s.sessionId
    if (!command) s.firstTurn = false
    // Première question d'un aparté : copie de la session principale.
    let fork = aside && !s.sessionId && !!main.sessionId
    let resume = s.sessionId ?? (fork ? main.sessionId! : undefined)
    if (fork) s.basedOn = main.items.at(-1)?.id ?? null
    const abort = new AbortController()
    s.abort = abort
    const started = Date.now()
    const firstItem = s.items.length
    let outcome = 'terminé'
    log(
      'info',
      'chat',
      `${tag(s)} : tour lancé (${command ? 'commande' : 'message'}${images.length ? `, ${images.length} image(s)` : ''}, ` +
        `${fork ? 'copie du fil principal' : resume ? 'reprise de session' : 'nouvelle session'})`
    )

    try {
      for (let attempt = 0; ; attempt++) {
        // Une commande (/compact) part telle quelle : pas de bloc de contexte devant.
        const preamble = command
          ? null
          : aside
            ? firstTurn
              ? asidePreamble({ project, forked: fork, lastMessage: lastAssistantText(main) })
              : null
            : contextPreamble({ project, firstTurn, newResources, manualEdits, resuming: !!resume })
        const progress: TurnProgress = { output: false, error: null, fatal: false }
        try {
          const body = [preamble, text].filter(Boolean).join('\n\n')
          await this.runQuery(s, images.length ? withImages(images, body) : body, resume, fork, abort, progress)
          break
        } catch (err) {
          if (abort.signal.aborted) {
            outcome = 'interrompu'
            this.push(s, { kind: 'info', id: randomUUID(), text: 'Réponse interrompue.', ts: Date.now() })
            break
          }
          // Session introuvable (fichier de session supprimé, autre machine…) :
          // on repart d'une nouvelle session plutôt que de bloquer le projet.
          const fatal = err instanceof TurnError && err.fatal
          if (resume && !progress.output && !fatal && attempt === 0 && !command) {
            this.push(s, {
              kind: 'info',
              id: randomUUID(),
              text: aside
                ? "La conversation principale n'a pas pu être copiée : le prof ne voit que son dernier message."
                : "La conversation précédente n'a pas pu être reprise : nouvelle session. Claude ne se souvient pas des échanges précédents, mais il retrouve le graphe.",
              ts: Date.now()
            })
            console.warn('[chat] reprise de session impossible :', err)
            s.sessionId = null
            resume = undefined
            fork = false
            firstTurn = true
            continue
          }
          throw err
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      outcome = 'en erreur'
      log('error', 'chat', `${tag(s)} : ${message}`, ...(err instanceof TurnError ? [] : [err]))
      this.push(s, { kind: 'error', id: randomUUID(), text: message, ts: Date.now() })
    } finally {
      for (const item of s.items) {
        if (item.kind === 'tool' && item.status === 'running') {
          item.status = abort.signal.aborted ? 'error' : 'ok'
          this.update(s, item)
        }
      }
      const tools = s.items.slice(firstItem).filter((i) => i.kind === 'tool')
      const failed = tools.filter((i) => i.status === 'error').length
      log(
        outcome === 'en erreur' ? 'error' : 'info',
        'chat',
        `${tag(s)} : tour ${outcome} en ${((Date.now() - started) / 1000).toFixed(1)} s, ${tools.length} outil(s)` +
          (failed ? `, ${failed} en échec` : '')
      )
      s.busy = false
      s.abort = null
      this.setDraft(s, '')
      this.emit({ slug: s.slug, thread: s.thread, type: 'activity', text: null })
      this.emit({ slug: s.slug, thread: s.thread, type: 'status', busy: false })
      this.save(s, true)
    }
  }

  private async runQuery(
    s: ChatSession,
    prompt: string | AsyncIterable<SDKUserMessage>,
    resume: string | undefined,
    fork: boolean,
    abort: AbortController,
    progress: TurnProgress
  ): Promise<void> {
    const cfg = this.settings()
    const dir = this.ws.store.dir(s.slug)
    const project = this.ws.store.get(s.slug)
    // Les outils non intégrés au prompt seraient cachés derrière ToolSearch, qui
    // n'est pas proposé : on charge d'office ceux des serveurs utilisateur
    // (sauf `"alwaysLoad": false` explicite dans la config).
    const userServers: Record<string, McpServerConfig> = Object.fromEntries(
      Object.entries(cfg.mcpServers)
        .filter(([name]) => name !== INTERNAL_SERVER)
        .map(([name, server]) => [name, { alwaysLoad: true, ...server } as McpServerConfig])
    )

    const options: Options = {
      cwd: dir,
      model: cfg.model,
      effort: cfg.effort,
      systemPrompt: systemPrompt(project),
      // Isolation : ni ~/.claude ni .claude/ du dossier (pas de CLAUDE.md, hooks, plugins…).
      settingSources: [],
      // Résumé automatique dès que la conversation dépasse la fenêtre choisie
      // (par défaut 200 k), bien avant la limite du modèle (jusqu'à 1 M).
      settings: { autoCompactWindow: cfg.autoCompactWindow },
      tools: BUILTIN_TOOLS,
      mcpServers: { ...userServers, [INTERNAL_SERVER]: createInternalServer(this.ws, s.slug, {
          onFigure: (figure) => this.push(s, { kind: 'figure', id: randomUUID(), title: figure.title, file: figure.file, ts: Date.now() })
        })
      },
      // Pas d'allowedTools : chaque appel passe par canUseTool (permission()), qui
      // autorise les outils MCP et les lectures dans le dossier du projet.
      permissionMode: 'default',
      canUseTool: async (toolName, input) => {
        const decision = this.permission(dir, toolName, input, s.thread)
        if (decision.behavior === 'deny') log('info', 'chat', `${tag(s)} : ${toolName} refusé (${decision.message})`)
        return decision
      },
      includePartialMessages: true,
      abortController: abort,
      env: cfg.apiKey ? { ...process.env, ANTHROPIC_API_KEY: cfg.apiKey } : { ...process.env },
      stderr: (data) => console.error('[claude]', data.trimEnd()),
      ...(resume ? { resume } : {}),
      ...(fork ? { forkSession: true } : {}),
      ...(cfg.executablePath ? { pathToClaudeCodeExecutable: cfg.executablePath } : {})
    }

    const q = query({ prompt, options })
    for await (const message of q) {
      this.handle(s, message, progress, cfg.autoCompactWindow)
      // Seuil réel du résumé automatique, lu une fois par tour (estimation locale, sans appel à l'API).
      if (message.type === 'system' && message.subtype === 'init') {
        q.getContextUsage({ detail: 'summary' }).then(
          (u) => {
            const threshold = u.autoCompactThreshold ?? u.maxTokens ?? null
            if (!s.context || s.context.threshold !== threshold || s.context.window !== u.maxTokens)
              this.setContext(s, { tokens: s.context?.tokens ?? u.totalTokens, window: u.maxTokens, threshold })
          },
          () => {}
        )
      }
    }
    if (progress.error) throw new TurnError(progress.error, progress.fatal)
  }

  /**
   * Dernier filet de sécurité : seules les lectures dans le dossier du projet
   * et les outils MCP (internes ou déclarés dans la config) sont permis.
   */
  private permission(dir: string, toolName: string, input: Record<string, unknown>, thread: ChatThread): PermissionResult {
    const internal = `mcp__${INTERNAL_SERVER}__`
    if (thread === 'aside' && toolName.startsWith(internal) && !ASIDE_TOOLS.includes(toolName.slice(internal.length)))
      return {
        behavior: 'deny',
        message: "Aparté : le graphe est en lecture seule. Propose la modification à l'élève ; il la demandera dans le fil principal."
      }
    if (BUILTIN_TOOLS.includes(toolName)) {
      const target = resolve(dir, str(input.file_path ?? input.path) || '.')
      if (target === dir || target.startsWith(dir + sep)) return { behavior: 'allow', updatedInput: input }
      return { behavior: 'deny', message: "Accès refusé : seuls les fichiers du projet sont lisibles (dossier resources/)." }
    }
    if (toolName.startsWith('mcp__')) return { behavior: 'allow', updatedInput: input }
    return { behavior: 'deny', message: `L'outil ${toolName} n'est pas disponible dans Amauta.` }
  }

  private handle(s: ChatSession, message: SDKMessage, progress: TurnProgress, window: number): void {
    switch (message.type) {
      case 'system':
        if (message.subtype === 'init') {
          s.sessionId = message.session_id
          this.save(s, true)
        } else if (message.subtype === 'compact_boundary') {
          const { trigger, pre_tokens, post_tokens } = message.compact_metadata
          progress.output = true
          this.push(s, {
            kind: 'info',
            id: randomUUID(),
            text:
              `${trigger === 'auto' ? 'Conversation résumée automatiquement' : 'Conversation résumée'} ` +
              `(${kTokens(pre_tokens)}${post_tokens ? ` → ${kTokens(post_tokens)}` : ''} tokens). ` +
              'Le prof garde un résumé des échanges ; le graphe et ton avancement sont intacts.',
            ts: Date.now()
          })
          if (post_tokens) this.setContext(s, { tokens: post_tokens, window: s.context?.window ?? window, threshold: s.context?.threshold ?? null })
          // Au message suivant, on redonne l'état complet du projet.
          s.firstTurn = true
        }
        break

      case 'stream_event': {
        if (message.parent_tool_use_id) break
        const event = message.event
        // L'écriture d'une figure peut prendre une minute : on le signale dès le début de l'appel.
        if (event.type === 'content_block_start' && event.content_block.type === 'tool_use' && event.content_block.name.endsWith('__show_figure'))
          this.emit({ slug: s.slug, thread: s.thread, type: 'activity', text: 'Le prof dessine une figure' })
        if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
          this.setDraft(s, s.draft + event.delta.text)
        }
        break
      }

      case 'assistant': {
        if (message.parent_tool_use_id) break
        this.emit({ slug: s.slug, thread: s.thread, type: 'activity', text: null })
        const usage = message.message.usage
        if (usage && !message.error) {
          // Taille du contexte de cette requête = tout ce que Claude a relu + ce qu'il a écrit.
          const tokens =
            (usage.input_tokens ?? 0) +
            (usage.cache_creation_input_tokens ?? 0) +
            (usage.cache_read_input_tokens ?? 0) +
            (usage.output_tokens ?? 0)
          if (tokens > 0 && tokens !== s.context?.tokens)
            this.setContext(s, { tokens, window: s.context?.window ?? window, threshold: s.context?.threshold ?? null })
        }
        if (message.error) {
          log('error', 'chat', `${tag(s)} : erreur de l'API (${message.error})`)
          progress.error = ASSISTANT_ERRORS[message.error] ?? `Erreur de l'API Claude (${message.error}).`
          progress.fatal = true
          break
        }
        for (const block of message.message.content) {
          if (block.type === 'text') {
            progress.output = true
            if (block.text.trim()) this.push(s, { kind: 'assistant', id: randomUUID(), text: block.text, ts: Date.now() })
            this.setDraft(s, '')
          } else if (block.type === 'tool_use') {
            progress.output = true
            this.push(s, {
              kind: 'tool',
              id: block.id,
              name: block.name,
              label: toolLabel(block.name, (block.input ?? {}) as Record<string, unknown>),
              status: 'running',
              ts: Date.now()
            })
          }
        }
        break
      }

      case 'user': {
        if (message.parent_tool_use_id) break
        const content = message.message.content
        if (!Array.isArray(content)) break
        for (const block of content) {
          if (block.type !== 'tool_result') continue
          const item = s.items.find((i) => i.kind === 'tool' && i.id === block.tool_use_id)
          if (item?.kind !== 'tool') continue
          item.status = block.is_error ? 'error' : 'ok'
          if (block.is_error) {
            item.error = toolResultText(block.content).slice(0, 600)
            log('warn', 'chat', `${tag(s)} : outil ${item.name} en échec : ${item.error.slice(0, 300)}`)
          }
          this.update(s, item)
        }
        break
      }

      case 'result': {
        s.sessionId = message.session_id
        const u = message.usage
        log(
          'info',
          'chat',
          // Coût et durée d'API du SDK : cumulés sur la session reprise, donc non journalisés.
          `${tag(s)} : ${message.subtype}, tokens entrée ${u.input_tokens} / cache lu ${u.cache_read_input_tokens ?? 0} / ` +
            `cache écrit ${u.cache_creation_input_tokens ?? 0} / sortie ${u.output_tokens}`
        )
        if (progress.error) break
        if (message.subtype !== 'success') {
          const details = 'errors' in message && Array.isArray(message.errors) ? message.errors.join(' ; ') : ''
          progress.error = `La réponse s'est arrêtée (${message.subtype})${details ? ` : ${details}` : ''}.`
        } else if (message.is_error) {
          progress.error = message.result || 'Erreur pendant la réponse.'
        }
        break
      }
    }
  }
}

/** « slug » ou « slug (aparté) », pour le journal. */
const tag = (s: ChatSession) => `${s.slug}${s.thread === 'aside' ? ' (aparté)' : ''}`
