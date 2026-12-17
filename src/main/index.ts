import { app, BrowserWindow, ipcMain } from 'electron'
import { join } from 'node:path'
import { TurnEngine } from './engine'

app.disableHardwareAcceleration() // saves VRAM for the models

const engine = new TurnEngine({ ollamaUrl: 'http://127.0.0.1:11434', model: 'gemma4:e4b' })

app.whenReady().then(() => {
  ipcMain.handle('start', async () => (await engine.start(), engine.transcript))
  ipcMain.handle('say', async (_e, text: string) => (await engine.say(text), engine.transcript))
  const win = new BrowserWindow({
    width: 800,
    height: 700,
    webPreferences: { preload: join(__dirname, '../preload/index.js') },
  })
  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else win.loadFile(join(__dirname, '../renderer/index.html'))
})

app.on('window-all-closed', () => app.quit())
