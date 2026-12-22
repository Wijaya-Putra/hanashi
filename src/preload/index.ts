import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('hanashi', {
  start: () => ipcRenderer.invoke('start'),
  say: (text: string) => ipcRenderer.invoke('say', text),
  hear: (samples: Float32Array) => ipcRenderer.invoke('hear', samples),
  cancelSilence: () => ipcRenderer.invoke('cancelSilence'),
  translate: (i: number) => ipcRenderer.invoke('translate', i),
  furigana: (i: number) => ipcRenderer.invoke('furigana', i),
  settings: () => ipcRenderer.invoke('settings'),
  partnerName: () => ipcRenderer.invoke('partnerName'),
  onPartnerName: (cb: (name: string) => void) => ipcRenderer.on('partnerName', (_e, n) => cb(n)),
  facts: () => ipcRenderer.invoke('facts'),
  editFact: (id: string, to: string) => ipcRenderer.invoke('editFact', id, to),
  deleteFact: (id: string) => ipcRenderer.invoke('deleteFact', id),
  onFacts: (cb: (facts: unknown, added: unknown) => void) => ipcRenderer.on('facts', (_e, f, a) => cb(f, a)),
  partnerFacts: () => ipcRenderer.invoke('partnerFacts'),
  editPartnerFact: (id: string, to: string) => ipcRenderer.invoke('editPartnerFact', id, to),
  deletePartnerFact: (id: string) => ipcRenderer.invoke('deletePartnerFact', id),
  onPartnerFacts: (cb: (partnerFacts: unknown) => void) => ipcRenderer.on('partnerFacts', (_e, f) => cb(f)),
  onTranscript: (cb: (t: unknown) => void) => ipcRenderer.on('transcript', (_e, t) => cb(t)),
  onAudio: (cb: (wav: Uint8Array) => void) => ipcRenderer.on('audio', (_e, w) => cb(w)),
})
