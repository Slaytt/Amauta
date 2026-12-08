import { mkdtempSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { closeLog, initLog, log } from '../src/main/log'

afterEach(() => closeLog())

describe('journal', () => {
  it('écrit les lignes du journal et recopie console.warn / console.error', () => {
    const dir = mkdtempSync(join(tmpdir(), 'amauta-log-'))
    const file = initLog(dir)
    const quiet = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    try {
      log('info', 'chat', 'tour lancé')
      console.warn('[cerveau] attention', { a: 1 })
      console.error('[ipc] échec', new Error('boum'))
    } finally {
      quiet.mockRestore()
    }
    const text = readFileSync(file, 'utf8')
    expect(text).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3} INFO  \[chat\] tour lancé$/m)
    expect(text).toMatch(/WARN  \[cerveau\] attention \{ a: 1 \}/)
    expect(text).toMatch(/ERROR \[ipc\] échec Error: boum/)
    // Pile d'appel indentée sous la ligne d'erreur.
    expect(text).toMatch(/\n {4,}at /)
  })

  it('garde un seul ancien fichier quand le journal dépasse la taille maximale', () => {
    const dir = mkdtempSync(join(tmpdir(), 'amauta-log-'))
    const file = initLog(dir, 200)
    for (let i = 0; i < 10; i++) log('info', 'test', `ligne ${i} ${'x'.repeat(40)}`)
    const old = join(dir, 'amauta.old.log')
    expect(existsSync(old)).toBe(true)
    expect(readFileSync(file, 'utf8')).toContain('ligne 9')
    expect(readFileSync(file, 'utf8').length).toBeLessThanOrEqual(200)
    expect(readFileSync(old, 'utf8')).not.toContain('ligne 0')
  })

  it('rend la console d’origine à la fermeture', () => {
    const warn = console.warn
    initLog(mkdtempSync(join(tmpdir(), 'amauta-log-')))
    expect(console.warn).not.toBe(warn)
    closeLog()
    expect(console.warn).toBe(warn)
  })
})
