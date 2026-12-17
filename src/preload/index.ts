import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('hanashi', {
  start: () => ipcRenderer.invoke('start'),
  say: (text: string) => ipcRenderer.invoke('say', text),
  onTranscript: (cb: (t: unknown) => void) => ipcRenderer.on('transcript', (_e, t) => cb(t)),
  onAudio: (cb: (wav: Uint8Array) => void) => ipcRenderer.on('audio', (_e, w) => cb(w)),
})
