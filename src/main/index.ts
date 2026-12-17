import { app, BrowserWindow, ipcMain } from 'electron'
import { join } from 'node:path'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { TurnEngine } from './engine'

app.disableHardwareAcceleration() // saves VRAM for the models

// Setting file: <userData>/settings.json. "voice" is the AivisSpeech speaker name (まお or コハク), read once per launch.
function loadSettings() {
  const file = join(app.getPath('userData'), 'settings.json')
  if (!existsSync(file)) writeFileSync(file, JSON.stringify({ voice: 'まお' }, null, 2))
  return { voice: 'まお', ...JSON.parse(readFileSync(file, 'utf-8').replace(/^\uFEFF/, '')) } as { voice: string }
}

app.whenReady().then(() => {
  const engine = new TurnEngine({
    ollamaUrl: 'http://127.0.0.1:11434',
    model: 'gemma4:e4b',
    voice: { url: 'http://127.0.0.1:10101', name: loadSettings().voice },
  })
  const result = () => ({ transcript: engine.transcript, wav: engine.audio })
  ipcMain.handle('start', async () => (await engine.start(), result()))
  ipcMain.handle('say', async (_e, text: string) => (await engine.say(text), result()))
  const win = new BrowserWindow({
    width: 800,
    height: 700,
    webPreferences: { preload: join(__dirname, '../preload/index.js') },
  })
  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else win.loadFile(join(__dirname, '../renderer/index.html'))
})

app.on('window-all-closed', () => app.quit())
