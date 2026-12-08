import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow, protocol, shell } from 'electron'
import { AgentService } from './agent/agent'
import { Brain } from './brain/brain'
import { ConfigStore } from './config'
import { FIGURE_SCHEME, serveFigureRequest } from './figures'
import { registerIpc } from './ipc'
import { initLog, log } from './log'
import { ProjectStore } from './projects/store'
import { Workspace } from './workspace'

const here = dirname(fileURLToPath(import.meta.url))

app.setName('Amauta')
// Permet de lancer une instance isolée (tests, essais) : AMAUTA_USER_DATA=/tmp/x npm run dev
if (process.env.AMAUTA_USER_DATA) app.setPath('userData', process.env.AMAUTA_USER_DATA)

/** Journal : ~/Library/Logs/Amauta, ou <userData>/logs pour une instance isolée. */
function logDir(): string {
  if (process.env.AMAUTA_USER_DATA) return join(app.getPath('userData'), 'logs')
  try {
    return app.getPath('logs')
  } catch {
    return join(app.getPath('userData'), 'logs')
  }
}
initLog(logDir())
log('info', 'app', `démarrage d'Amauta ${app.getVersion()} (Electron ${process.versions.electron}, ${app.isPackaged ? 'app packagée' : 'développement'})`)
app.on('render-process-gone', (_e, _wc, d) => log('error', 'fenêtre', `processus de rendu arrêté : ${d.reason} (code ${d.exitCode})`))
app.on('child-process-gone', (_e, d) =>
  log(d.reason === 'clean-exit' ? 'info' : 'error', 'processus', `${d.type}${d.name ? ` (${d.name})` : ''} arrêté : ${d.reason} (code ${d.exitCode})`)
)
app.on('before-quit', () => log('info', 'app', 'fermeture'))

// Figures interactives du prof, affichées dans des iframes isolées (voir figures.ts).
protocol.registerSchemesAsPrivileged([
  { scheme: FIGURE_SCHEME, privileges: { standard: true, secure: true, corsEnabled: true, supportFetchAPI: true } }
])

/**
 * Une app lancée depuis le Finder hérite d'un PATH minimal : on récupère
 * celui du shell de connexion pour que les serveurs MCP (uv, python…) se lancent.
 */
function adoptLoginShellPath(): void {
  if (!app.isPackaged) return
  try {
    const shellPath = execFileSync(process.env.SHELL || '/bin/zsh', ['-ilc', 'printf "%s" "$PATH"'], {
      encoding: 'utf8',
      timeout: 4000
    })
    if (shellPath.trim()) process.env.PATH = shellPath.trim()
  } catch (err) {
    console.warn('[app] PATH du shell indisponible :', err)
  }
}

/** Dans l'app packagée, le binaire Claude Code est hors de l'archive asar (asarUnpack). */
function claudeExecutable(): string | undefined {
  if (!app.isPackaged) return undefined
  try {
    const require = createRequire(import.meta.url)
    const pkg = require.resolve(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/package.json`)
    return join(dirname(pkg), 'claude').replace(`app.asar${'/'}`, `app.asar.unpacked/`)
  } catch (err) {
    console.warn('[app] binaire Claude Code introuvable :', err)
    return undefined
  }
}

let mainWindow: BrowserWindow | null = null
let openProject: string | null = null

function send(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload)
}

/** Erreurs de l'interface (et des figures) recopiées dans le journal. */
function watchRenderer(win: BrowserWindow): void {
  const wc = win.webContents
  wc.on('console-message', (e) => {
    if (e.level !== 'warning' && e.level !== 'error') return
    const where = e.sourceId ? ` (${e.sourceId.replace(/^.*\/renderer\//, 'renderer/')}:${e.lineNumber})` : ''
    log(e.level === 'error' ? 'error' : 'warn', 'interface', `${e.message}${where}`)
  })
  wc.on('preload-error', (_e, path, err) => log('error', 'interface', `preload ${path} :`, err))
  wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
    if (code !== -3) log('error', 'interface', `chargement raté (${code} ${desc}) : ${url}${isMainFrame ? '' : ' [cadre]'}`)
  })
  win.on('unresponsive', () => log('warn', 'fenêtre', 'la fenêtre ne répond plus'))
  win.on('responsive', () => log('info', 'fenêtre', 'la fenêtre répond de nouveau'))
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 940,
    minWidth: 980,
    minHeight: 640,
    show: false,
    title: 'Amauta',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 17 },
    backgroundColor: '#f3efe7',
    webPreferences: {
      preload: join(here, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  mainWindow.once('ready-to-show', () => mainWindow?.show())
  watchRenderer(mainWindow)

  // Liens externes (réponses de Claude) : navigateur par défaut, jamais dans l'app.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  // Une figure ne peut naviguer que vers une autre figure (pas de page web dans le chat).
  mainWindow.webContents.on('will-frame-navigate', (event) => {
    if (!event.isMainFrame && !event.url.startsWith(`${FIGURE_SCHEME}:`)) event.preventDefault()
  })
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url !== mainWindow?.webContents.getURL()) {
      event.preventDefault()
      if (/^https?:/.test(url)) void shell.openExternal(url)
    }
  })

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void mainWindow.loadFile(join(here, '../renderer/index.html'))
  }
  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

app.whenReady().then(() => {
  adoptLoginShellPath()

  const config = new ConfigStore()
  const brain = new Brain(join(app.getPath('userData'), 'brain-index.sqlite'))
  brain.setRoot(config.get().brainPath)
  const store = new ProjectStore(config.get().projectsPath)
  const ws = new Workspace(store, brain)
  const executablePath = claudeExecutable()
  protocol.handle(FIGURE_SCHEME, (request) => serveFigureRequest(request.url, (slug) => store.dir(slug)))

  const agent = new AgentService(
    ws,
    () => ({
      model: config.get().model,
      effort: config.get().effort,
      apiKey: config.apiKey(),
      mcpServers: config.get().mcpServers,
      autoCompactWindow: config.get().autoCompactWindow,
      executablePath
    }),
    (event) => send('chat:event', event)
  )

  const pushOpenProject = () => {
    if (!openProject || !store.exists(openProject)) return
    try {
      send('project:changed', ws.view(openProject))
    } catch (err) {
      console.warn('[app] vue du projet indisponible :', err)
    }
  }
  ws.on('project-changed', (slug: string) => {
    if (slug === openProject) pushOpenProject()
  })
  // Une validation ou une note modifiée dans le cerveau peut changer les badges « déjà vu ».
  ws.on('brain-changed', pushOpenProject)

  registerIpc({
    config,
    ws,
    agent,
    setOpenProject: (slug) => {
      openProject = slug
    }
  })

  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
  app.on('before-quit', () => {
    agent.stopAll()
    ws.unwatchProject()
    brain.close()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
