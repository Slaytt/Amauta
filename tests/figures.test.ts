import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FIGURE_CSP, figureDocument, figureUrl, resolveFigureRequest, saveFigure, serveFigureRequest } from '../src/main/figures'

let tmp: string
const projectDir = (slug: string) => join(tmp, 'projects', slug)

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'amauta-fig-'))
})
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

describe('figures', () => {
  it('enregistre la figure dans figures/ sans écraser une figure du même titre', () => {
    const a = saveFigure(projectDir('p'), 'Projection orthogonale sur $u$', '<svg></svg>')
    const b = saveFigure(projectDir('p'), 'Projection orthogonale sur $u$', '<p>bis</p>')
    expect(a.file).toBe('projection-orthogonale-sur-u.html')
    expect(b.file).not.toBe(a.file)
    const doc = readFileSync(join(projectDir('p'), 'figures', a.file), 'utf8')
    expect(doc).toContain('<svg></svg>')
    expect(doc).toContain(FIGURE_CSP)
    expect(doc).toContain('amauta-fig://lib/katex/katex.min.js')
  })

  it("échappe le titre dans l'en-tête du document", () => {
    expect(figureDocument('a < b </title><script>', '')).toContain('<title>a &lt; b &lt;/title&gt;&lt;script&gt;</title>')
  })

  it('ne sert que les figures des projets et la distribution de KaTeX', () => {
    expect(resolveFigureRequest(figureUrl('mon-projet', 'fig.html'), projectDir)).toBe(join(projectDir('mon-projet'), 'figures', 'fig.html'))
    expect(resolveFigureRequest('amauta-fig://project/mon-projet/../../secret.html', projectDir)).toBeNull()
    expect(resolveFigureRequest('amauta-fig://project/..%2F..%2Fx/fig.html', projectDir)).toBeNull()
    expect(resolveFigureRequest('amauta-fig://project/mon-projet/project.yaml', projectDir)).toBeNull()
    expect(resolveFigureRequest('amauta-fig://lib/katex/..%2F..%2Fpackage.json', projectDir)).toBeNull()
    const css = resolveFigureRequest('amauta-fig://lib/katex/katex.min.css', projectDir)
    expect(css && existsSync(css)).toBe(true)
    const font = resolveFigureRequest('amauta-fig://lib/katex/fonts/KaTeX_Main-Regular.woff2', projectDir)
    expect(font && existsSync(font)).toBe(true)
  })

  it('sert la figure avec sa CSP, et 404 sinon', async () => {
    const { file } = saveFigure(projectDir('p'), 'Test', '<b>ok</b>')
    const res = serveFigureRequest(figureUrl('p', file), projectDir)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-security-policy')).toBe(FIGURE_CSP)
    expect(await res.text()).toContain('<b>ok</b>')
    expect(serveFigureRequest(figureUrl('p', 'absente.html'), projectDir).status).toBe(404)
  })
})
