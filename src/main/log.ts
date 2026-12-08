import { appendFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { format } from 'node:util'

/**
 * Journal de l'app (par défaut ~/Library/Logs/Amauta/amauta.log), à suivre
 * avec `tail -f`. On n'y écrit que des métadonnées : jamais le texte des
 * messages, des réponses du prof ni la clé API.
 */

export const LOG_FILE = 'amauta.log'
const OLD_FILE = 'amauta.old.log'
const MAX_BYTES = 5_000_000

export type LogLevel = 'info' | 'warn' | 'error'

interface LogState {
  file: string
  old: string
  size: number
  maxBytes: number
  restore: () => void
}

let state: LogState | null = null

const pad = (n: number, w = 2) => String(n).padStart(w, '0')
function stamp(d = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
}

function write(level: LogLevel, text: string): void {
  if (!state) return
  const line = `${stamp()} ${level.toUpperCase().padEnd(5)} ${text.replace(/\n(?!$)/g, '\n    ')}\n`
  const bytes = Buffer.byteLength(line)
  try {
    if (state.size > 0 && state.size + bytes > state.maxBytes) {
      rmSync(state.old, { force: true })
      renameSync(state.file, state.old)
      state.size = 0
    }
    appendFileSync(state.file, line)
    state.size += bytes
  } catch {
    // Un journal qui ne peut pas s'écrire ne doit jamais faire tomber l'app.
  }
}

/** Écrit une ligne « [scope] message » dans le journal. */
export function log(level: LogLevel, scope: string, ...args: unknown[]): void {
  write(level, `[${scope}] ${format(...args)}`)
}

/**
 * Ouvre le journal dans `dir` et y recopie console.warn / console.error du
 * processus principal, ainsi que les plantages non rattrapés.
 */
export function initLog(dir: string, maxBytes = MAX_BYTES): string {
  closeLog()
  mkdirSync(dir, { recursive: true })
  const file = join(dir, LOG_FILE)
  const size = existsSync(file) ? statSync(file).size : 0

  const { warn, error } = console
  console.warn = (...args: unknown[]) => {
    warn(...args)
    write('warn', format(...args))
  }
  console.error = (...args: unknown[]) => {
    error(...args)
    write('error', format(...args))
  }
  // Monitor : on note le plantage sans changer le comportement par défaut.
  const onCrash = (err: Error, origin: string) => write('error', `[processus] plantage (${origin}) : ${format(err)}`)
  const onRejection = (reason: unknown) => write('error', `[processus] promesse rejetée non gérée : ${format(reason)}`)
  process.on('uncaughtExceptionMonitor', onCrash)
  process.on('unhandledRejection', onRejection)

  state = {
    file,
    old: join(dir, OLD_FILE),
    size,
    maxBytes,
    restore: () => {
      console.warn = warn
      console.error = error
      process.off('uncaughtExceptionMonitor', onCrash)
      process.off('unhandledRejection', onRejection)
    }
  }
  return file
}

/** Arrête le journal et rend la console d'origine (tests). */
export function closeLog(): void {
  state?.restore()
  state = null
}
