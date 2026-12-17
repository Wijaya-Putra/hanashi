import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('hanashi', {
  start: () => ipcRenderer.invoke('start'),
  say: (text: string) => ipcRenderer.invoke('say', text),
})
