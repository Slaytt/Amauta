/** Retire les accents : « Équation » → « Equation ». */
export function stripAccents(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '')
}

/** Identifiant kebab-case ASCII : « Analyse en composantes principales » → « analyse-en-composantes-principales ». */
export function slugify(s: string, max = 60): string {
  return stripAccents(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/g, '')
}

export const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export function isValidId(id: string): boolean {
  return ID_PATTERN.test(id)
}

/** Forme normalisée pour comparer des noms : « Analyse-en-Composantes » ≡ « analyse en composantes ». */
export function normalizeName(s: string): string {
  return stripAccents(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/** Date locale au format AAAA-MM-JJ. */
export function today(date = new Date()): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}
