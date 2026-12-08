// Outils internes exposés à Claude via un serveur MCP in-process du SDK.
// Claude construit le graphe uniquement par ces outils structurés ; chaque
// appel passe par le Workspace, ce qui met l'UI à jour en direct.

import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { findNode, GraphError, removeEdge, removeGroup, removeNode, updateNode, upsertGroup, addEdge } from '@shared/graph'
import { slugify } from '@shared/text'
import { DEPTHS, GOAL_ID, type Project } from '@shared/types'
import { MAX_FIGURE_HTML, saveFigure, type SavedFigure } from '../figures'
import type { Workspace } from '../workspace'

export const INTERNAL_SERVER = 'amauta'

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean }

const ok = (text: string): ToolResult => ({ content: [{ type: 'text', text }] })
const fail = (text: string): ToolResult => ({ content: [{ type: 'text', text }], isError: true })

/** Exécute une opération ; les erreurs métier sont renvoyées à Claude comme résultat d'erreur lisible. */
async function run(fn: () => string): Promise<ToolResult> {
  try {
    return ok(fn())
  } catch (err) {
    if (err instanceof GraphError) return fail(err.message)
    return fail(`Erreur : ${err instanceof Error ? err.message : String(err)}`)
  }
}

/** Représentation compacte du graphe, lisible par Claude. */
export function describeGraph(ws: Workspace, project: Project): string {
  const views = ws.nodeViews(project)
  const lines: string[] = []
  lines.push(`Projet : ${project.title} (id ${project.id})`)
  lines.push(`Objectif (nœud « ${GOAL_ID} ») : ${project.goal || '(non défini)'}`)
  lines.push(`Ressources : ${project.resources.length ? project.resources.join(', ') : '(aucune)'}`)
  lines.push('')
  lines.push(`Sections, de haut en bas (${project.groups.length}) :`)
  for (const g of project.groups) lines.push(`- ${g.id} : ${g.title}`)
  lines.push('')
  const acquired = views.filter((n) => n.done).length
  lines.push(`Nœuds (${views.length}, dont ${acquired} acquis) :`)
  for (const n of views) {
    const flags = [
      `section ${n.group ?? '(aucune)'}`,
      `profondeur ${n.depth}`,
      n.dejaVu ? `déjà vu${n.knownFrom.length ? ` (validé dans : ${n.knownFrom.join(', ')})` : ''}` : n.inBrain ? 'dans le cerveau' : 'nouveau',
      n.done ? `acquis (${n.validatedBy})` : 'non acquis'
    ]
    lines.push(`- ${n.concept} « ${n.displayTitle} » [${flags.join(' ; ')}] — rôle : ${n.role || '(vide)'}`)
  }
  lines.push('')
  lines.push(`Arêtes, prérequis → dépendant (${project.edges.length}) :`)
  for (const e of project.edges) lines.push(`- ${e.from} → ${e.to}`)
  return lines.join('\n')
}

export interface ServerHooks {
  /** Une figure vient d'être enregistrée : le chat l'affiche. */
  onFigure?: (figure: SavedFigure) => void
}

export const FIGURE_TOOL_DESCRIPTION = `Affiche dans le chat une figure interactive : schéma, diagramme, graphe de fonction, figure géométrique, illustration d'un algorithme… À utiliser pour TOUT visuel, à la place de l'art ASCII.

\`html\` est un fragment HTML (contenu de <body>) : SVG, canvas, <style> et <script> inline. Il est affiché dans un cadre isolé, en largeur variable (≈ 360 à 860 px) : rends-le adaptable (SVG avec viewBox et width="100%", canvas redimensionné à la largeur du conteneur). La hauteur s'ajuste toute seule au contenu (garde-la sous ≈ 600 px).
- Aucun accès réseau, aucune bibliothèque externe : JavaScript natif uniquement. KaTeX est déjà chargé : le texte entre $...$ ou $$...$$ présent au chargement est rendu automatiquement ; pour du texte modifié par ton script, appelle renderMath(element), ou tex("\\frac{a}{b}", element, displayMode). Dans un SVG, place les formules dans un <foreignObject> ou superpose un <div> positionné.
- Styles de base fournis : police et couleurs de l'app via les variables CSS --ink, --ink-soft, --ink-faint, --line, --accent, --accent-soft, --moss, --moss-soft, --indigo, --indigo-soft ; boutons, curseurs et la classe .controls (rangée de contrôles) déjà stylés. Fond : var(--card).
- Rends-la interactive quand ça aide à comprendre : curseur sur un paramètre avec mise à jour en direct, points déplaçables, survol qui affiche une valeur, étapes « Suivant / Précédent » pour un algorithme. Une figure statique propre convient pour un simple schéma.
- Reste compact : la figure fait partie de la conversation (elle compte dans sa taille).`

export function createInternalServer(ws: Workspace, slug: string, hooks: ServerHooks = {}) {
  const depth = z.enum(DEPTHS)

  return createSdkMcpServer({
    name: INTERNAL_SERVER,
    version: '1.0.0',
    // Schémas complets dans le prompt : pas de recherche d'outils à la demande.
    alwaysLoad: true,
    tools: [
      tool(
        'get_graph',
        "Renvoie l'état actuel du graphe du projet : objectif, sections dans l'ordre, nœuds (statut déjà vu / acquis, profondeur, rôle) et arêtes. À appeler avant de modifier un graphe existant : l'utilisateur peut l'avoir modifié à la main.",
        {},
        async () => run(() => describeGraph(ws, ws.store.get(slug))),
        { annotations: { readOnlyHint: true, openWorldHint: false } }
      ),

      tool(
        'search_brain',
        "Cherche dans la mémoire cerveau de l'utilisateur (concepts qu'il connaît, partagés entre projets) par id, titre, alias ou contenu des notes. À utiliser avant add_concept pour réutiliser l'id d'un concept existant.",
        {
          query: z.string().min(1).describe('Mots-clés, nom ou alias du concept'),
          limit: z.number().int().min(1).max(50).optional().describe('Nombre maximal de résultats (10 par défaut)')
        },
        async ({ query, limit }) =>
          run(() => {
            const results = ws.brain.search(query, limit ?? 10)
            if (!results.length) return `Aucun concept trouvé dans le cerveau pour « ${query} ».`
            return results
              .map((c) => {
                const last = c.lastValidation
                  ? `dernière validation ${c.lastValidation.date} (${c.lastValidation.depth}, ${c.lastValidation.by}, projet ${c.lastValidation.project || '?'}${c.lastValidation.context ? ` ; ${c.lastValidation.context.slice(0, 160)}` : ''})`
                  : 'aucune validation (note écrite à la main)'
                const aliases = c.aliases.length ? ` alias : ${c.aliases.join(', ')} ;` : ''
                return `- ${c.id} « ${c.title} » ;${aliases} ${c.validationCount} validation(s), ${last}`
              })
              .join('\n')
          }),
        { annotations: { readOnlyHint: true, openWorldHint: false } }
      ),

      tool(
        'get_concept',
        "Détail d'un concept du cerveau : titre, alias, notes libres de l'utilisateur et historique complet des validations, avec pour chacune le cadre (projet, objectif, rôle de la notion) et, si le prof a validé, ce que l'utilisateur avait démontré.",
        { id: z.string().min(1).describe('Id du concept') },
        async ({ id }) =>
          run(() => {
            const c = ws.brain.get(id)
            const node = findNode(ws.store.get(slug), id)
            const inProject = node
              ? `\nPrésent dans ce projet : rôle « ${node.role} », profondeur ${node.depth}, ${node.done ? 'acquis' : 'non acquis'}.`
              : ''
            if (!c) return `Le concept « ${id} » n'est pas dans le cerveau (jamais validé).${inProject}`
            const validations = c.validations.length
              ? c.validations
                  .map(
                    (v) =>
                      `  - ${v.date} : ${v.depth}, par ${v.by}, projet ${v.project || '?'}` +
                      (v.context ? `\n    cadre : ${v.context}` : '') +
                      (v.evidence ? `\n    démontré : ${v.evidence}` : '')
                  )
                  .join('\n')
              : '  (aucune)'
            return [
              `${c.id} « ${c.title} »`,
              `Alias : ${c.aliases.join(', ') || '(aucun)'}`,
              `Validations :\n${validations}`,
              `Notes :\n${c.body.trim() || '(vides)'}`
            ].join('\n') + inProject
          }),
        { annotations: { readOnlyHint: true, openWorldHint: false } }
      ),

      tool(
        'set_goal',
        `Définit l'objectif du projet : le nœud spécial « ${GOAL_ID} », affiché en haut du graphe. Une phrase concrète et vérifiable.`,
        { goal: z.string().min(1).describe('Objectif, LaTeX autorisé entre $...$') },
        async ({ goal }) =>
          run(() => {
            ws.store.mutate(slug, (p) => {
              p.goal = goal.trim()
            })
            return 'Objectif enregistré.'
          })
      ),

      tool(
        'upsert_group',
        "Crée ou renomme une section du graphe (groupe de cartes). Les sections s'affichent de haut en bas dans l'ordre de la liste : la première est la plus proche de l'objectif, les fondations sont en bas.",
        {
          id: z.string().min(1).describe('Id kebab-case ASCII de la section'),
          title: z.string().min(1).describe('Titre affiché, ex. « Les 5 étapes du calcul, à savoir faire »'),
          position: z.number().int().min(0).optional().describe('Position (0 = tout en haut). Omise : fin de liste pour une nouvelle section, inchangée sinon.')
        },
        async ({ id, title, position }) =>
          run(() => {
            const gid = slugify(id)
            ws.store.mutate(slug, (p) => upsertGroup(p, gid, title.trim(), position))
            const order = ws.store.get(slug).groups.map((g) => g.id).join(', ')
            return `Section « ${gid} » enregistrée. Ordre actuel : ${order}.`
          })
      ),

      tool(
        'remove_group',
        'Supprime une section. Ses nœuds restent dans le graphe, sans section.',
        { id: z.string().min(1) },
        async ({ id }) =>
          run(() => {
            ws.store.mutate(slug, (p) => removeGroup(p, id))
            return `Section « ${id} » supprimée.`
          })
      ),

      tool(
        'add_concept',
        "Ajoute un nœud (concept à apprendre) au graphe. Si le concept existe déjà dans le cerveau (même id, titre ou alias), son id est réutilisé et la carte apparaît « déjà vu ».",
        {
          id: z.string().min(1).describe('Id kebab-case ASCII ; réutilise l\'id du cerveau si le concept y est déjà'),
          title: z.string().min(1).describe('Titre court, LaTeX autorisé entre $...$'),
          aliases: z.array(z.string()).optional().describe('Autres noms (sigles, traduction anglaise…)'),
          role: z.string().min(1).describe('UNE phrase : à quoi sert ce concept DANS CE PROJET (pas une définition générale)'),
          depth: depth.describe('Profondeur visée dans ce projet'),
          group: z.string().optional().describe('Id de la section')
        },
        async (args) =>
          run(() => {
            const res = ws.addConcept(slug, {
              id: args.id,
              title: args.title,
              aliases: args.aliases,
              role: args.role,
              depth: args.depth,
              group: args.group ?? null
            })
            const status = res.dejaVu ? 'déjà vu (connu dans le cerveau)' : 'nouveau'
            const notes = res.notes.length ? ` Notes : ${res.notes.join(' ; ')}.` : ''
            return `Nœud « ${res.concept} » ajouté (${status}).${notes}`
          })
      ),

      tool(
        'update_node',
        "Modifie un nœud existant. `done: true` le marque acquis, validé par le prof : ne l'utilise que si l'utilisateur vient de démontrer qu'il maîtrise la notion à la profondeur visée (réponse juste à ta question ou ton exercice). Cela ajoute une validation dans son cerveau, avec `evidence` (obligatoire) : elle servira, dans d'autres projets, à savoir dans quel cadre et sur quelle preuve la notion a été acquise.",
        {
          concept: z.string().min(1).describe('Id du nœud'),
          title: z.string().min(1).optional(),
          role: z.string().min(1).optional(),
          depth: depth.optional(),
          group: z.string().nullable().optional().describe('Id de la section, ou null pour aucune'),
          done: z.boolean().optional(),
          evidence: z
            .string()
            .min(1)
            .max(1000)
            .optional()
            .describe(
              "Obligatoire avec done: true. Une ou deux phrases : ce que l'utilisateur a démontré (question ou exercice réussi, avec la formule ou le résultat clé en LaTeX) et dans quel cas (dimension, hypothèses, exemple traité)."
            )
        },
        async ({ concept, done, evidence, ...patch }) =>
          run(() => {
            if (done === true && !evidence?.trim())
              throw new GraphError(
                "Pour valider, ajoute `evidence` : ce que l'utilisateur vient de démontrer et dans quel cas. Elle est gardée dans son cerveau."
              )
            const changes = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined))
            if (Object.keys(changes).length) ws.store.mutate(slug, (p) => updateNode(p, concept, changes))
            if (done !== undefined) ws.setDone(slug, concept, done, 'prof', evidence)
            if (!Object.keys(changes).length && done === undefined) return 'Rien à modifier.'
            return `Nœud « ${concept} » mis à jour.${
              done
                ? ' Validation « prof » ajoutée au cerveau. Avant d’attaquer la notion suivante, prends le court recul prévu (« Garder le cap »).'
                : ''
            }`
          })
      ),

      tool(
        'remove_node',
        'Supprime un nœud du graphe, avec ses arêtes. Le cerveau n\'est pas modifié.',
        { concept: z.string().min(1) },
        async ({ concept }) =>
          run(() => {
            ws.store.mutate(slug, (p) => removeNode(p, concept))
            return `Nœud « ${concept} » supprimé.`
          })
      ),

      tool(
        'add_edge',
        `Ajoute une dépendance : « from » est un prérequis de « to ». « to » peut valoir « ${GOAL_ID} » pour relier un concept terminal à l'objectif. Les cycles sont refusés.`,
        {
          from: z.string().min(1).describe('Id du prérequis'),
          to: z.string().min(1).describe(`Id du nœud qui en dépend, ou « ${GOAL_ID} »`)
        },
        async ({ from, to }) =>
          run(() => {
            ws.store.mutate(slug, (p) => addEdge(p, from, to))
            return `Arête ${from} → ${to} ajoutée.`
          })
      ),

      tool(
        'show_figure',
        FIGURE_TOOL_DESCRIPTION,
        {
          title: z.string().min(1).max(120).describe('Titre court affiché au-dessus de la figure'),
          html: z.string().min(1).max(MAX_FIGURE_HTML).describe('Fragment HTML de la figure (contenu de <body>)')
        },
        async ({ title, html }) =>
          run(() => {
            const figure = saveFigure(ws.store.dir(slug), title, html)
            hooks.onFigure?.(figure)
            return `Figure « ${title} » affichée dans le chat (figures/${figure.file}). L'utilisateur la voit : ne la décris pas en détail, commente seulement ce qu'il faut y regarder.`
          })
      ),

      tool(
        'remove_edge',
        'Supprime une dépendance entre deux nœuds.',
        { from: z.string().min(1), to: z.string().min(1) },
        async ({ from, to }) =>
          run(() => {
            ws.store.mutate(slug, (p) => removeEdge(p, from, to))
            return `Arête ${from} → ${to} supprimée.`
          })
      )
    ]
  })
}
