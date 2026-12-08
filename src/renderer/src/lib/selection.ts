/** Longueur max. d'un passage cité dans un aparté. */
const MAX_QUOTE = 1500

const BLOCKS = 'p, li, h1, h2, h3, h4, pre, blockquote, tr, .katex-display'

/**
 * Texte sélectionné dans un message du chat, en Markdown : les formules
 * rendues par KaTeX redeviennent leur source LaTeX ($P_t$ et non « PtP_tPt »).
 * null si la sélection est vide ou hors des messages.
 */
export function chatSelection(): string | null {
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null
  const range = sel.getRangeAt(0).cloneRange()
  const el = (n: Node) => (n instanceof Element ? n : n.parentElement)
  if (!el(range.commonAncestorContainer)?.closest('.chat-list')) return null
  if (!el(range.startContainer)?.closest('.msg') && !el(range.endContainer)?.closest('.msg')) return null

  // Une formule à moitié sélectionnée est prise en entier.
  const formula = (n: Node) => {
    const k = el(n)?.closest('.katex')
    return k ? (k.closest('.katex-display') ?? k) : null
  }
  const start = formula(range.startContainer)
  if (start) range.setStartBefore(start)
  const end = formula(range.endContainer)
  if (end) range.setEndAfter(end)

  const frag = range.cloneContents()
  const tex = (k: Element) => k.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim()
  for (const k of frag.querySelectorAll('.katex-display')) {
    const src = tex(k)
    k.replaceWith(src ? `\n$$${src}$$\n` : (k.textContent ?? ''))
  }
  for (const k of frag.querySelectorAll('.katex')) {
    const src = tex(k)
    k.replaceWith(src ? `$${src}$` : (k.textContent ?? ''))
  }
  for (const b of frag.querySelectorAll(BLOCKS)) b.append('\n')

  const text = (frag.textContent ?? '')
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim()
  if (!text) return null
  return text.length > MAX_QUOTE ? `${text.slice(0, MAX_QUOTE)}…` : text
}

/** Passage cité en tête d'une question (blockquote Markdown). */
export function quoteMarkdown(quote: string): string {
  return quote
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n')
}
