import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { AmautaApi, ChatEvent, ProjectView } from '@shared/types'

/** Retire le préfixe « Error invoking remote method 'x': Error: » des erreurs IPC. */
async function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  try {
    return (await ipcRenderer.invoke(channel, ...args)) as T
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    throw new Error(message.replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, ''))
  }
}

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T) => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

const api: AmautaApi = {
  getConfig: () => invoke('config:get'),
  setConfig: (patch) => invoke('config:set', patch),
  pickFolder: (defaultPath) => invoke('dialog:pickFolder', defaultPath),

  listProjects: () => invoke('projects:list'),
  createProject: (input) => invoke('projects:create', input),
  openProject: (slug) => invoke('project:open', slug),
  revealProject: (slug) => invoke('project:reveal', slug),

  addResources: (slug, paths) => invoke('resources:add', slug, paths),
  pickResources: (slug) => invoke('resources:pick', slug),
  openResource: (slug, rel) => invoke('resources:open', slug, rel),
  getPathForFile: (file) => webUtils.getPathForFile(file),

  graph: (slug, op) => invoke('graph:op', slug, op),

  chatState: (slug, thread = 'main') => invoke('chat:state', slug, thread),
  chatSend: (slug, text, thread = 'main', images = []) => invoke('chat:send', slug, text, thread, images),
  chatStop: (slug, thread = 'main') => invoke('chat:stop', slug, thread),
  asideReset: (slug) => invoke('aside:reset', slug),
  chatCompact: (slug) => invoke('chat:compact', slug),
  chatNewConversation: (slug) => invoke('chat:new', slug),

  onProjectChanged: (cb) => subscribe<ProjectView>('project:changed', cb),
  onChatEvent: (cb) => subscribe<ChatEvent>('chat:event', cb)
}

contextBridge.exposeInMainWorld('amauta', api)
