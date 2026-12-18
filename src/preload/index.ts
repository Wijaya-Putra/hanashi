import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('hanashi', {
  start: () => ipcRenderer.invoke('start'),
  say: (text: string) => ipcRenderer.invoke('say', text),
  hear: (samples: Float32Array) => ipcRenderer.invoke('hear', samples),
  listening: () => ipcRenderer.invoke('listening'),
  translate: (i: number) => ipcRenderer.invoke('translate', i),
  furigana: (i: number) => ipcRenderer.invoke('furigana', i),
  settings: () => ipcRenderer.invoke('settings'),
  facts: () => ipcRenderer.invoke('facts'),
  editFact: (text: string, to: string) => ipcRenderer.invoke('editFact', text, to),
  deleteFact: (text: string) => ipcRenderer.invoke('deleteFact', text),
  onFacts: (cb: (facts: unknown, added: unknown) => void) => ipcRenderer.on('facts', (_e, f, a) => cb(f, a)),
  onTranscript: (cb: (t: unknown) => void) => ipcRenderer.on('transcript', (_e, t) => cb(t)),
  onAudio: (cb: (wav: Uint8Array) => void) => ipcRenderer.on('audio', (_e, w) => cb(w)),
})
