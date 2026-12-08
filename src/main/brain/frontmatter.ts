// Lecture / écriture des fichiers concepts (Markdown + frontmatter YAML),
// compatibles Obsidian. L'écriture passe par l'API Document de `yaml` pour
// préserver l'ordre des clés, les commentaires et le corps de la note.

import { basename } from 'node:path'
import { Document, isSeq, parseDocument } from 'yaml'
import type { BrainConcept, Validation } from '@shared/types'

const FRONTMATTER = /^﻿?---[ \t]*\r?\n((?:[\s\S]*?\r?\n)?)---[ \t]*(?:\r?\n|$)/

export function splitNote(text: string): { yaml: string | null; body: string } {
  const m = FRONTMATTER.exec(text)
  if (!m) return { yaml: null, body: text }
  return { yaml: m[1] ?? '', body: text.slice(m[0].length) }
}

function toStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((v) => v !== null && v !== undefined).map((v) => String(v).trim()).filter(Boolean)
  if (typeof value === 'string' && value.trim()) return [value.trim()]
  return []
}

function toValidation(value: unknown): Validation | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  const date = v.date instanceof Date ? v.date.toISOString().slice(0, 10) : String(v.date ?? '')
  const text = (x: unknown) => (typeof x === 'string' && x.trim() ? x.trim() : undefined)
  const context = text(v.context)
  const evidence = text(v.evidence)
  return {
    date,
    depth: String(v.depth ?? ''),
    by: v.by === 'prof' ? 'prof' : 'self',
    project: String(v.project ?? ''),
    ...(context ? { context } : {}),
    ...(evidence ? { evidence } : {})
  }
}

/** Renvoie null si le fichier n'est pas un concept (pas de frontmatter ou pas d'`id`). */
export function parseConcept(text: string, path: string): BrainConcept | null {
  const { yaml, body } = splitNote(text)
  if (yaml === null) return null
  const doc = parseDocument(yaml)
  if (doc.errors.length) return null
  const data = doc.toJS() as Record<string, unknown> | null
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  if (data.id === null || data.id === undefined || String(data.id).trim() === '') return null
  const id = String(data.id).trim()
  const title = typeof data.title === 'string' && data.title.trim() ? data.title.trim() : basename(path, '.md')
  const validations = Array.isArray(data.validations)
    ? data.validations.map(toValidation).filter((v): v is Validation => v !== null)
    : []
  return { id, title, aliases: toStringArray(data.aliases), validations, body, path }
}

function validationNode(v: Validation) {
  return {
    date: v.date,
    depth: v.depth,
    by: v.by,
    project: v.project,
    ...(v.context ? { context: v.context } : {}),
    ...(v.evidence ? { evidence: v.evidence } : {})
  }
}

/** Ajoute une validation à l'historique d'un fichier concept existant, sans toucher au reste. */
export function appendValidation(text: string, v: Validation): string {
  const { yaml, body } = splitNote(text)
  const doc = parseDocument(yaml ?? '')
  const existing = doc.get('validations', true)
  if (isSeq(existing)) {
    existing.flow = false
    existing.items.push(doc.createNode(validationNode(v)))
  } else {
    doc.set('validations', doc.createNode([validationNode(v)]))
  }
  return `---\n${doc.toString({ lineWidth: 0 })}---\n${body}`
}

export function createConceptNote(input: {
  id: string
  title: string
  aliases: string[]
  validations: Validation[]
  body?: string
}): string {
  const doc = new Document({
    id: input.id,
    title: input.title,
    ...(input.aliases.length ? { aliases: input.aliases } : {}),
    validations: input.validations.map(validationNode)
  })
  const aliases = doc.get('aliases', true)
  if (isSeq(aliases)) aliases.flow = true
  return `---\n${doc.toString({ lineWidth: 0 })}---\n${input.body ?? ''}`
}
