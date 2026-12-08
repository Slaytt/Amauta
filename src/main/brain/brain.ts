// Mémoire cerveau : les fichiers .md du dossier `brainPath` sont la source de
// vérité ; un index SQLite (node:sqlite, FTS5) est reconstruit au démarrage
// puis tenu à jour par un watcher sur le dossier.

import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, watch, writeFileSync, type FSWatcher } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { BrainConcept, BrainConceptSummary, Validation } from '@shared/types'
import { normalizeName } from '@shared/text'
import { appendValidation, createConceptNote, parseConcept } from './frontmatter'

interface Row {
  id: string
  title: string
  aliases: string
  validations: string
  body: string
  path: string
}

function isHiddenSegment(name: string): boolean {
  return name.startsWith('.') || name === 'node_modules'
}

export class Brain extends EventEmitter {
  private db: DatabaseSync
  private root: string | null = null
  private watcher: FSWatcher | null = null
  private pending = new Set<string>()
  private fullRescan = false
  private timer: NodeJS.Timeout | null = null

  constructor(dbPath = ':memory:') {
    super()
    this.db = new DatabaseSync(dbPath)
    this.db.exec(`
      DROP TABLE IF EXISTS concepts;
      DROP TABLE IF EXISTS names;
      DROP TABLE IF EXISTS concepts_fts;
      CREATE TABLE concepts (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        aliases TEXT NOT NULL,
        validations TEXT NOT NULL,
        body TEXT NOT NULL,
        path TEXT NOT NULL UNIQUE
      );
      CREATE TABLE names (norm TEXT NOT NULL, id TEXT NOT NULL);
      CREATE INDEX names_norm ON names(norm);
      CREATE VIRTUAL TABLE concepts_fts USING fts5(
        id, title, aliases, body, tokenize = 'unicode61 remove_diacritics 2'
      );
    `)
  }

  get path(): string | null {
    return this.root
  }

  /** Change de dossier cerveau : reconstruit l'index et relance le watcher. */
  setRoot(root: string): void {
    this.stopWatching()
    this.root = resolve(root)
    mkdirSync(this.root, { recursive: true })
    this.rebuild()
    this.startWatching()
  }

  rebuild(): void {
    if (!this.root) return
    this.db.exec('BEGIN')
    try {
      this.db.exec('DELETE FROM concepts; DELETE FROM names; DELETE FROM concepts_fts;')
      for (const file of this.walk(this.root)) this.indexFile(file)
      this.db.exec('COMMIT')
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
    this.emit('changed')
  }

  close(): void {
    this.stopWatching()
    this.db.close()
  }

  // ------------------------------------------------------------ lecture

  get(id: string): BrainConcept | null {
    const row = this.db.prepare('SELECT * FROM concepts WHERE id = ?').get(id) as Row | undefined
    return row ? this.fromRow(row) : null
  }

  /** Concept dont l'id, le titre ou un alias correspond exactement (à la casse et aux accents près) à l'un des noms. */
  findExact(names: string[]): BrainConcept | null {
    const stmt = this.db.prepare('SELECT id FROM names WHERE norm = ? LIMIT 1')
    for (const name of names) {
      const norm = normalizeName(name)
      if (!norm) continue
      const hit = stmt.get(norm) as { id: string } | undefined
      if (hit) return this.get(hit.id)
    }
    return null
  }

  search(query: string, limit = 10): BrainConceptSummary[] {
    const results: BrainConcept[] = []
    const exact = this.findExact([query])
    if (exact) results.push(exact)
    const tokens = normalizeName(query).split(' ').filter(Boolean)
    if (tokens.length) {
      const match = tokens.map((t) => `"${t}"*`).join(' OR ')
      const rows = this.db
        .prepare(
          `SELECT c.* FROM concepts_fts f JOIN concepts c ON c.id = f.id
           WHERE concepts_fts MATCH ? ORDER BY bm25(concepts_fts, 10.0, 8.0, 8.0, 1.0) LIMIT ?`
        )
        .all(match, limit) as unknown as Row[]
      for (const row of rows) if (!results.some((r) => r.id === row.id)) results.push(this.fromRow(row))
    }
    return results.slice(0, limit).map((c) => ({
      id: c.id,
      title: c.title,
      aliases: c.aliases,
      validationCount: c.validations.length,
      lastValidation: c.validations.at(-1) ?? null
    }))
  }

  count(): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM concepts').get() as { n: number }).n
  }

  // ------------------------------------------------------------ écriture

  /**
   * Ajoute une validation au concept global, en créant le fichier `<id>.md`
   * s'il n'existe pas encore (avec le titre et les alias du nœud de projet).
   */
  addValidation(id: string, fallback: { title: string; aliases: string[] }, v: Validation): BrainConcept {
    if (!this.root) throw new Error("Le dossier cerveau n'est pas configuré.")
    const existing = this.get(id)
    let file: string
    if (existing) {
      file = existing.path
      writeFileSync(file, appendValidation(readFileSync(file, 'utf8'), v), 'utf8')
    } else {
      file = join(this.root, `${id}.md`)
      for (let i = 2; existsSync(file); i++) file = join(this.root, `${id}-${i}.md`)
      writeFileSync(file, createConceptNote({ id, title: fallback.title, aliases: fallback.aliases, validations: [v] }), 'utf8')
    }
    this.indexFile(file)
    this.emit('changed')
    return this.get(id)!
  }

  // ------------------------------------------------------------ index

  private fromRow(row: Row): BrainConcept {
    return {
      id: row.id,
      title: row.title,
      aliases: JSON.parse(row.aliases),
      validations: JSON.parse(row.validations),
      body: row.body,
      path: row.path
    }
  }

  private walk(dir: string): string[] {
    const out: string[] = []
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return out
    }
    for (const entry of entries) {
      if (isHiddenSegment(entry.name)) continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) out.push(...this.walk(full))
      else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) out.push(full)
    }
    return out
  }

  private removePath(path: string): void {
    const prefix = `${path}${sep}`
    const rows = this.db
      .prepare('SELECT id FROM concepts WHERE path = ? OR substr(path, 1, ?) = ?')
      .all(path, prefix.length, prefix) as { id: string }[]
    for (const { id } of rows) {
      this.db.prepare('DELETE FROM concepts WHERE id = ?').run(id)
      this.db.prepare('DELETE FROM names WHERE id = ?').run(id)
      this.db.prepare('DELETE FROM concepts_fts WHERE id = ?').run(id)
    }
  }

  private indexFile(path: string): void {
    this.removePath(path)
    let concept: BrainConcept | null
    try {
      concept = parseConcept(readFileSync(path, 'utf8'), path)
    } catch {
      return
    }
    if (!concept) return
    const clash = this.db.prepare('SELECT path FROM concepts WHERE id = ?').get(concept.id) as { path: string } | undefined
    if (clash) {
      console.warn(`[cerveau] id « ${concept.id} » en double : ${path} ignoré (déjà défini dans ${clash.path}).`)
      return
    }
    this.db
      .prepare('INSERT INTO concepts (id, title, aliases, validations, body, path) VALUES (?, ?, ?, ?, ?, ?)')
      .run(concept.id, concept.title, JSON.stringify(concept.aliases), JSON.stringify(concept.validations), concept.body, path)
    const names = new Set([concept.id, concept.title, ...concept.aliases].map(normalizeName).filter(Boolean))
    const insertName = this.db.prepare('INSERT INTO names (norm, id) VALUES (?, ?)')
    for (const norm of names) insertName.run(norm, concept.id)
    this.db
      .prepare('INSERT INTO concepts_fts (id, title, aliases, body) VALUES (?, ?, ?, ?)')
      .run(concept.id, concept.title, [...names, ...concept.aliases].join(' '), concept.body)
  }

  // ------------------------------------------------------------ watcher

  private startWatching(): void {
    if (!this.root) return
    try {
      this.watcher = watch(this.root, { recursive: true }, (_event, filename) => {
        if (filename === null) this.fullRescan = true
        else this.pending.add(filename.toString())
        this.schedule()
      })
      this.watcher.on('error', (err) => console.warn('[cerveau] watcher :', err))
    } catch (err) {
      console.warn('[cerveau] impossible de surveiller le dossier :', err)
    }
  }

  private stopWatching(): void {
    this.watcher?.close()
    this.watcher = null
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.pending.clear()
    this.fullRescan = false
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => this.flush(), 250)
  }

  private flush(): void {
    this.timer = null
    const root = this.root
    if (!root) return
    if (this.fullRescan) {
      this.fullRescan = false
      this.pending.clear()
      this.rebuild()
      return
    }
    const changed = [...this.pending]
    this.pending.clear()
    for (const rel of changed) {
      if (rel.split(/[\\/]/).some(isHiddenSegment)) continue
      const abs = resolve(root, rel)
      if (relative(root, abs).startsWith('..')) continue
      let stat
      try {
        stat = statSync(abs)
      } catch {
        stat = null
      }
      if (!stat) this.removePath(abs)
      else if (stat.isDirectory()) for (const f of this.walk(abs)) this.indexFile(f)
      else if (abs.toLowerCase().endsWith('.md')) this.indexFile(abs)
    }
    this.emit('changed')
  }
}
