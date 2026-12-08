// Projets : `<projectsPath>/<slug>/project.yaml` + `resources/`. Le fichier
// YAML est la source de vérité ; il est relu à la demande et réécrit en entier
// à chaque modification.

import { EventEmitter } from 'node:events'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { parse, stringify } from 'yaml'
import {
  isDepth,
  type AddResourcesResult,
  type Project,
  type ProjectGroup,
  type ProjectNode
} from '@shared/types'
import { slugify } from '@shared/text'

export const PROJECT_FILE = 'project.yaml'
export const RESOURCE_EXTENSIONS = ['.pdf', '.md', '.markdown', '.txt']

const str = (v: unknown): string => (typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v))
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})

function parseNode(raw: unknown): ProjectNode | null {
  const n = obj(raw)
  const concept = str(n.concept).trim()
  if (!concept) return null
  const node: ProjectNode = {
    concept,
    role: str(n.role),
    depth: isDepth(n.depth) ? n.depth : 'comprendre',
    group: n.group === null || n.group === undefined || n.group === '' ? null : str(n.group),
    done: n.done === true,
    validatedBy: n.validatedBy === 'self' || n.validatedBy === 'prof' ? n.validatedBy : null
  }
  if (typeof n.title === 'string' && n.title.trim()) node.title = n.title.trim()
  const aliases = arr(n.aliases).map(str).filter(Boolean)
  if (aliases.length) node.aliases = aliases
  return node
}

export function parseProject(text: string, slug: string): Project {
  const data = obj(parse(text))
  return {
    id: slug,
    title: str(data.title) || slug,
    goal: str(data.goal),
    resources: arr(data.resources).map(str).filter(Boolean),
    groups: arr(data.groups)
      .map((g): ProjectGroup => ({ id: str(obj(g).id), title: str(obj(g).title) || str(obj(g).id) }))
      .filter((g) => g.id),
    nodes: arr(data.nodes)
      .map(parseNode)
      .filter((n): n is ProjectNode => n !== null),
    edges: arr(data.edges)
      .map((e) => ({ from: str(obj(e).from), to: str(obj(e).to) }))
      .filter((e) => e.from && e.to)
  }
}

export function serializeProject(p: Project): string {
  const data = {
    id: p.id,
    title: p.title,
    goal: p.goal,
    resources: p.resources,
    groups: p.groups.map((g) => ({ id: g.id, title: g.title })),
    nodes: p.nodes.map((n) => ({
      concept: n.concept,
      ...(n.title !== undefined ? { title: n.title } : {}),
      ...(n.aliases?.length ? { aliases: n.aliases } : {}),
      role: n.role,
      depth: n.depth,
      group: n.group,
      done: n.done,
      validatedBy: n.validatedBy
    })),
    edges: p.edges.map((e) => ({ from: e.from, to: e.to }))
  }
  return stringify(data, { lineWidth: 0 })
}

export class ProjectStore extends EventEmitter {
  private cache = new Map<string, Project>()
  /** Dernier contenu écrit par l'app, pour ignorer nos propres écritures dans le watcher. */
  private lastWritten = new Map<string, string>()

  constructor(private root: string) {
    super()
    mkdirSync(root, { recursive: true })
  }

  get path(): string {
    return this.root
  }

  setRoot(root: string): void {
    this.root = root
    this.cache.clear()
    this.lastWritten.clear()
    mkdirSync(root, { recursive: true })
  }

  dir(slug: string): string {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new Error(`Projet invalide : ${slug}`)
    return join(this.root, slug)
  }

  file(slug: string): string {
    return join(this.dir(slug), PROJECT_FILE)
  }

  exists(slug: string): boolean {
    return existsSync(this.file(slug))
  }

  list(): { project: Project; updatedAt: number }[] {
    let entries
    try {
      entries = readdirSync(this.root, { withFileTypes: true })
    } catch {
      return []
    }
    const out: { project: Project; updatedAt: number }[] = []
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue
      try {
        if (!this.exists(entry.name)) continue
        out.push({ project: this.get(entry.name), updatedAt: statSync(this.file(entry.name)).mtimeMs })
      } catch (err) {
        console.warn(`[projets] ${entry.name} ignoré :`, err)
      }
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt)
  }

  create(title: string, goal: string): Project {
    const base = slugify(title) || 'projet'
    let slug = base
    for (let i = 2; existsSync(join(this.root, slug)); i++) slug = `${base}-${i}`
    mkdirSync(join(this.dir(slug), 'resources'), { recursive: true })
    const project: Project = { id: slug, title: title.trim(), goal: goal.trim(), resources: [], groups: [], nodes: [], edges: [] }
    this.write(slug, project)
    return project
  }

  get(slug: string): Project {
    const cached = this.cache.get(slug)
    if (cached) return cached
    return this.reload(slug)
  }

  /** Relit project.yaml depuis le disque. */
  reload(slug: string): Project {
    const text = readFileSync(this.file(slug), 'utf8')
    const project = parseProject(text, slug)
    this.cache.set(slug, project)
    return project
  }

  /** True si le fichier sur disque diffère de ce que l'app y a écrit en dernier. */
  changedOnDisk(slug: string): boolean {
    try {
      return readFileSync(this.file(slug), 'utf8') !== this.lastWritten.get(slug)
    } catch {
      return false
    }
  }

  /**
   * Applique une modification sur une copie du projet ; si elle réussit, le
   * projet est réécrit sur disque et l'événement `changed` est émis.
   */
  mutate<T>(slug: string, fn: (p: Project) => T): T {
    const draft = structuredClone(this.get(slug))
    const result = fn(draft)
    this.write(slug, draft)
    this.emit('changed', slug)
    return result
  }

  private write(slug: string, project: Project): void {
    const text = serializeProject(project)
    const file = this.file(slug)
    const tmp = `${file}.tmp`
    writeFileSync(tmp, text, 'utf8')
    renameSync(tmp, file)
    this.lastWritten.set(slug, text)
    this.cache.set(slug, project)
  }

  /** Copie des fichiers dans `resources/` et les ajoute à la liste du projet. */
  addResources(slug: string, paths: string[]): AddResourcesResult {
    const added: string[] = []
    const rejected: string[] = []
    const resDir = join(this.dir(slug), 'resources')
    mkdirSync(resDir, { recursive: true })
    for (const src of paths) {
      const ext = extname(src).toLowerCase()
      let isFile = false
      try {
        isFile = statSync(src).isFile()
      } catch {
        isFile = false
      }
      if (!isFile || !RESOURCE_EXTENSIONS.includes(ext)) {
        rejected.push(basename(src))
        continue
      }
      const stem = basename(src, extname(src))
      let name = `${stem}${ext}`
      for (let i = 2; existsSync(join(resDir, name)); i++) name = `${stem} (${i})${ext}`
      copyFileSync(src, join(resDir, name))
      added.push(`resources/${name}`)
    }
    if (added.length) this.mutate(slug, (p) => p.resources.push(...added))
    return { added, rejected }
  }
}
