import { join } from 'node:path'
import { BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import { GraphError } from '@shared/graph'
import type { ChatThread, ConfigPatch, GraphOp, ImageUpload } from '@shared/types'
import type { AgentService } from './agent/agent'
import type { ConfigStore } from './config'
import { RESOURCE_EXTENSIONS } from './projects/store'
import type { Workspace } from './workspace'

interface Context {
  config: ConfigStore
  ws: Workspace
  agent: AgentService
  /** Projet affiché dans la fenêtre (pour pousser ses mises à jour). */
  setOpenProject(slug: string | null): void
}

/**
 * Enregistre un handler IPC. Les erreurs sont renvoyées au renderer avec un
 * message lisible (sans le préfixe technique d'Electron, retiré côté preload).
 */
function handle<A extends unknown[], R>(channel: string, fn: (event: IpcMainInvokeEvent, ...args: A) => R | Promise<R>) {
  ipcMain.handle(channel, async (event, ...args) => {
    try {
      return await fn(event, ...(args as A))
    } catch (err) {
      if (!(err instanceof GraphError)) console.error(`[ipc] ${channel}`, err)
      throw err instanceof Error ? err : new Error(String(err))
    }
  })
}

export function registerIpc(ctx: Context): void {
  const { config, ws, agent } = ctx

  handle('config:get', () => config.public())
  handle('config:set', (_e, patch: ConfigPatch) => {
    const { brainChanged, projectsChanged } = config.update(patch)
    if (brainChanged) ws.brain.setRoot(config.get().brainPath)
    if (projectsChanged) {
      agent.reset()
      ws.unwatchProject()
      ws.store.setRoot(config.get().projectsPath)
      ctx.setOpenProject(null)
    }
    return config.public()
  })
  handle('dialog:pickFolder', async (e, defaultPath?: string) => {
    const win = BrowserWindow.fromWebContents(e.sender)!
    const res = await dialog.showOpenDialog(win, {
      properties: ['openDirectory', 'createDirectory'],
      defaultPath
    })
    return res.canceled ? null : (res.filePaths[0] ?? null)
  })

  handle('projects:list', () => ws.summaries())
  handle('projects:create', (_e, input: { title: string; goal: string }) => {
    if (!input.title?.trim()) throw new Error('Le titre du projet est obligatoire.')
    const project = ws.store.create(input.title, input.goal ?? '')
    return ws.summaries().find((p) => p.id === project.id)!
  })
  handle('project:open', (_e, slug: string) => {
    const view = ws.view(slug)
    ctx.setOpenProject(slug)
    ws.watchProject(slug)
    return view
  })
  handle('project:reveal', async (_e, slug: string) => {
    shell.showItemInFolder(ws.store.file(slug))
  })

  handle('resources:add', (_e, slug: string, paths: string[]) => ws.store.addResources(slug, paths))
  handle('resources:pick', async (e, slug: string) => {
    const win = BrowserWindow.fromWebContents(e.sender)!
    const res = await dialog.showOpenDialog(win, {
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'PDF, Markdown, texte', extensions: RESOURCE_EXTENSIONS.map((x) => x.slice(1)) }]
    })
    if (res.canceled) return { added: [], rejected: [] }
    return ws.store.addResources(slug, res.filePaths)
  })
  handle('resources:open', async (_e, slug: string, rel: string) => {
    if (!ws.store.get(slug).resources.includes(rel)) throw new Error('Ressource inconnue.')
    const err = await shell.openPath(join(ws.store.dir(slug), rel))
    if (err) throw new Error(err)
  })

  handle('graph:op', (_e, slug: string, op: GraphOp) => ws.apply(slug, op))

  const thread = (t: unknown): ChatThread => (t === 'aside' ? 'aside' : 'main')
  handle('chat:state', (_e, slug: string, t?: ChatThread) => agent.state(slug, thread(t)))
  handle('chat:send', (_e, slug: string, text: string, t?: ChatThread, images?: ImageUpload[]) =>
    agent.send(slug, text, thread(t), Array.isArray(images) ? images : [])
  )
  handle('chat:stop', (_e, slug: string, t?: ChatThread) => agent.stop(slug, thread(t)))
  handle('aside:reset', (_e, slug: string) => agent.resetAside(slug))
  handle('chat:compact', (_e, slug: string) => agent.compact(slug))
  handle('chat:new', (_e, slug: string) => agent.newConversation(slug))
}
