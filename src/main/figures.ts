// Figures interactives du prof (outil show_figure).
//
// Claude écrit un fragment HTML (SVG, canvas, JS) ; on l'enveloppe dans un
// document complet enregistré dans `<projet>/figures/<id>.html`, servi par le
// protocole `amauta-fig:` et affiché dans le chat dans une iframe isolée
// (sandbox sans same-origin, CSP sans aucun accès réseau). Seule bibliothèque
// fournie : KaTeX, servie localement depuis node_modules.

import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, extname, join, normalize, sep } from 'node:path'
import { slugify } from '@shared/text'

export const FIGURE_SCHEME = 'amauta-fig'
export const FIGURES_DIR = 'figures'

/** Taille max. du fragment HTML d'une figure (caractères). */
export const MAX_FIGURE_HTML = 200_000

/** Aucune requête réseau : scripts et styles inline, KaTeX servi par le protocole. */
export const FIGURE_CSP = [
  "default-src 'none'",
  `script-src 'unsafe-inline' ${FIGURE_SCHEME}:`,
  `style-src 'unsafe-inline' ${FIGURE_SCHEME}:`,
  `font-src ${FIGURE_SCHEME}: data:`,
  'img-src data: blob:',
  "form-action 'none'",
  "base-uri 'none'"
].join('; ')

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,80}\.html$/
/** Images jointes aux messages (attachments.ts). */
const ATTACHMENT_RE = /^[a-z0-9][a-z0-9-]{0,80}\.(png|jpg)$/
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/

const BASE_CSS = `
:root{--paper:#f3efe7;--panel:#faf8f3;--card:#fffdf8;--ink:#1f1b16;--ink-soft:#574f45;--ink-faint:#8f8578;--line:#e2dbcf;--line-strong:#cdc3b3;--accent:#b0502a;--accent-soft:#f5e4d8;--moss:#4c6b37;--moss-soft:#e4ecd7;--indigo:#3c4d7a;--indigo-soft:#e2e6f0;
--serif:'Iowan Old Style','Charter','New York',ui-serif,Georgia,serif;--sans:-apple-system,BlinkMacSystemFont,'SF Pro Text','Helvetica Neue',system-ui,sans-serif;--mono:ui-monospace,'SF Mono',Menlo,monospace;color-scheme:light}
*{box-sizing:border-box}
html,body{margin:0;background:var(--card);color:var(--ink);font:14px/1.45 var(--sans);-webkit-font-smoothing:antialiased}
body{padding:14px 16px 16px;overflow-x:hidden}
svg,canvas,img{max-width:100%}
svg{font-family:var(--sans)}
h1,h2,h3{font-family:var(--serif);font-weight:600;margin:0 0 .5em}
h1{font-size:18px}h2{font-size:16px}h3{font-size:14px}
p{margin:.4em 0}
button{font:inherit;font-size:13px;padding:4px 11px;border-radius:7px;border:1px solid var(--line-strong);background:var(--card);color:var(--ink);cursor:pointer}
button:hover{border-color:var(--ink-faint)}
button.primary{background:var(--ink);border-color:var(--ink);color:var(--card)}
input[type=range]{accent-color:var(--accent);vertical-align:middle}
input[type=checkbox],input[type=radio]{accent-color:var(--accent)}
input[type=number],input[type=text],select{font:inherit;font-size:13px;padding:3px 6px;border:1px solid var(--line-strong);border-radius:6px;background:var(--card);color:var(--ink)}
label{font-size:13px;color:var(--ink-soft)}
.controls{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;margin:10px 0}
.muted{color:var(--ink-faint)}
.katex{font-size:1.05em}
`

const BRIDGE = `
(function(){
  var opts={delimiters:[{left:'$$',right:'$$',display:true},{left:'$',right:'$',display:false}],throwOnError:false};
  window.renderMath=function(el){try{renderMathInElement(el||document.body,opts)}catch(e){}};
  window.tex=function(src,el,display){try{katex.render(String(src),el,{throwOnError:false,displayMode:!!display})}catch(e){el.textContent=src}};
  var last=0;
  function report(){var h=Math.ceil(document.documentElement.getBoundingClientRect().height);if(h!==last){last=h;parent.postMessage({type:'amauta-figure-size',height:h},'*')}}
  addEventListener('DOMContentLoaded',function(){window.renderMath(document.body);report();new ResizeObserver(report).observe(document.documentElement)});
  addEventListener('load',report);
  addEventListener('error',function(e){var d=document.createElement('pre');d.style.cssText='color:#b0502a;white-space:pre-wrap;font:12px var(--mono)';d.textContent='Erreur dans la figure : '+(e.message||e);document.body.appendChild(d)});
})();
`

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** Document complet d'une figure, à partir du fragment écrit par Claude. */
export function figureDocument(title: string, html: string): string {
  const lib = `${FIGURE_SCHEME}://lib/katex`
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${FIGURE_CSP}">
<title>${escapeHtml(title)}</title>
<link rel="stylesheet" href="${lib}/katex.min.css">
<script src="${lib}/katex.min.js"></script>
<script src="${lib}/contrib/auto-render.min.js"></script>
<style>${BASE_CSS}</style>
<script>${BRIDGE}</script>
</head>
<body>
${html}
</body>
</html>
`
}

export interface SavedFigure {
  /** Nom du fichier dans `figures/`. */
  file: string
  title: string
}

/** Enregistre une figure dans le dossier du projet. */
export function saveFigure(projectDir: string, title: string, html: string): SavedFigure {
  const dir = join(projectDir, FIGURES_DIR)
  mkdirSync(dir, { recursive: true })
  const base = (slugify(title) || 'figure').slice(0, 60).replace(/-+$/, '') || 'figure'
  let file = `${base}.html`
  while (existsSync(join(dir, file))) file = `${base}-${randomBytes(2).toString('hex')}.html`
  writeFileSync(join(dir, file), figureDocument(title, html), 'utf8')
  return { file, title }
}

/** URL d'une figure pour l'iframe du chat. */
export const figureUrl = (slug: string, file: string) => `${FIGURE_SCHEME}://project/${slug}/${file}`

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg'
}

/** URL d'une image jointe à un message du chat. */
export const attachmentUrl = (slug: string, file: string) => `${FIGURE_SCHEME}://attachment/${slug}/${file}`

let katexDist: string | null = null
function katexDir(): string {
  if (!katexDist) katexDist = dirname(createRequire(import.meta.url).resolve('katex'))
  return katexDist
}

/**
 * Résout une URL `amauta-fig:` en fichier local, ou null si elle sort des
 * emplacements autorisés (figures d'un projet, distribution de KaTeX).
 */
export function resolveFigureRequest(url: string, projectDir: (slug: string) => string): string | null {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return null
  }
  const parts = decodeURIComponent(u.pathname).split('/').filter(Boolean)
  if (u.host === 'project' && parts.length === 2 && SLUG_RE.test(parts[0]) && NAME_RE.test(parts[1])) {
    return join(projectDir(parts[0]), FIGURES_DIR, parts[1])
  }
  if (u.host === 'attachment' && parts.length === 2 && SLUG_RE.test(parts[0]) && ATTACHMENT_RE.test(parts[1])) {
    return join(projectDir(parts[0]), 'attachments', parts[1])
  }
  if (u.host === 'lib' && parts[0] === 'katex' && parts.length > 1) {
    const root = katexDir()
    const target = normalize(join(root, ...parts.slice(1)))
    if (target.startsWith(root + sep) && MIME[extname(target)]) return target
  }
  return null
}

/** Réponse du protocole `amauta-fig:`. */
export function serveFigureRequest(url: string, projectDir: (slug: string) => string): Response {
  const file = resolveFigureRequest(url, projectDir)
  if (!file) return new Response('Introuvable', { status: 404 })
  try {
    const body = readFileSync(file)
    const headers: Record<string, string> = {
      'Content-Type': MIME[extname(file)] ?? 'application/octet-stream',
      // Les iframes sandboxées ont une origine opaque : les polices de KaTeX
      // sont chargées en CORS.
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-cache'
    }
    if (extname(file) === '.html') headers['Content-Security-Policy'] = FIGURE_CSP
    return new Response(body, { headers })
  } catch {
    return new Response('Introuvable', { status: 404 })
  }
}
