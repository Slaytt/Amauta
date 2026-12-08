import { Fragment, memo } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import rehypeKatex from 'rehype-katex'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { cn } from '../lib/cn'

/**
 * remark-math ne comprend que $…$ et $$…$$ : on convertit les délimiteurs
 * \(…\) et \[…\] pour que toute formule soit rendue, jamais affichée brute.
 */
export function normalizeMath(text: string): string {
  return text
    .replace(/\\\[([\s\S]+?)\\\]/g, (_m, tex: string) => `\n$$\n${tex.trim()}\n$$\n`)
    .replace(/\\\(([\s\S]+?)\\\)/g, (_m, tex: string) => `$${tex.trim()}$`)
}

const katexOptions = { throwOnError: false, strict: 'ignore' as const }

const link: Components['a'] = ({ href, children }) => (
  <a href={href} target="_blank" rel="noreferrer">
    {children}
  </a>
)

export const Markdown = memo(function Markdown({ text, className }: { text: string; className?: string }) {
  return (
    <div className={cn('md', className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[[rehypeKatex, katexOptions]]}
        components={{ a: link }}
      >
        {normalizeMath(text)}
      </ReactMarkdown>
    </div>
  )
})

const inlineComponents: Components = {
  p: ({ children }) => <Fragment>{children}</Fragment>,
  a: link
}

/** Markdown sur une ligne (titres et rôles des cartes, libellés). */
export const InlineMarkdown = memo(function InlineMarkdown({ text, className }: { text: string; className?: string }) {
  return (
    <span className={cn('md-inline', className)}>
      <ReactMarkdown
        remarkPlugins={[remarkMath]}
        rehypePlugins={[[rehypeKatex, katexOptions]]}
        components={inlineComponents}
        disallowedElements={['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'pre', 'hr', 'img', 'br']}
        unwrapDisallowed
      >
        {normalizeMath(text)}
      </ReactMarkdown>
    </span>
  )
})
