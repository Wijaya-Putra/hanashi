import { app, BrowserWindow, ipcMain } from 'electron'
import { join } from 'node:path'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { TurnEngine } from './engine'
import { DEFAULTS, parseSettings } from './settings'
import { startService, stopService, Service } from './services'
import type { ChildProcess } from 'node:child_process'

app.disableHardwareAcceleration() // saves VRAM for the models

// Setting file: <userData>/settings.json, read at launch; "personality" is read again at each session start. "voice" is the AivisSpeech speaker name (まお or コハク).
// "pushToTalk" is an optional key code (for example "F2"); empty means voice detection alone ends a turn.
function loadSettings() {
  const file = join(app.getPath('userData'), 'settings.json')
  if (!existsSync(file)) writeFileSync(file, JSON.stringify(DEFAULTS, null, 2))
  return parseSettings(readFileSync(file, 'utf-8'))
}

// Services the app starts when they are down. Paths are the per-user install folders.
const programs = join(process.env.LOCALAPPDATA ?? '', 'Programs')
const aivisDir = join(programs, 'AivisSpeech', 'AivisSpeech', 'AivisSpeech-Engine')
// shortcut: whisper.cpp runs from the milestone 1 bench folder (dev only); move it when the app is packaged.
const whisperDir = join(app.getAppPath(), 'bench', 'bin', 'whispercpp', 'Release')
const whisperModel = join(app.getAppPath(), 'bench', 'models', 'ggml-large-v3-turbo-q8_0.bin')
const SERVICES: Service[] = [
  { name: 'Ollama', url: 'http://127.0.0.1:11434', cmd: join(programs, 'Ollama', 'ollama.exe'), args: ['serve'] },
  { name: 'AivisSpeech', url: 'http://127.0.0.1:10101', cmd: join(aivisDir, 'run.exe'), cwd: aivisDir },
  {
    name: 'whisper.cpp',
    url: 'http://127.0.0.1:8080',
    cmd: join(whisperDir, 'whisper-server.exe'),
    args: ['-m', whisperModel, '--host', '127.0.0.1', '--port', '8080', '-l', 'ja'],
    cwd: whisperDir,
  },
]
const started: ChildProcess[] = []
let closeEngine: (() => Promise<void>) | undefined
let closed = false

app.on('before-quit', (e) => {
  // The close work runs once (the engine limits its time), then the app quits for real.
  if (!closed && closeEngine) {
    e.preventDefault()
    closed = true
    void closeEngine().finally(() => app.quit())
    return
  }
  started.splice(0).forEach((c) => void stopService(c)) // stops only what this app started
})

app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    webPreferences: { preload: join(__dirname, '../preload/index.js') },
  })
  const settings = loadSettings()
  const engine = new TurnEngine({
    ollamaUrl: 'http://127.0.0.1:11434',
    model: 'gemma4:e4b',
    voice: { url: 'http://127.0.0.1:10101', name: settings.voice },
    whisperUrl: 'http://127.0.0.1:8080',
    silenceMs: settings.checkInMs,
    personality: () => loadSettings().personality,
    onPartnerName: (name) => win.webContents.send('partnerName', name),
    onChange: (t) => win.webContents.send('transcript', t),
    onAudio: (wav) => win.webContents.send('audio', wav),
    onFacts: (facts, added) => win.webContents.send('facts', facts, added),
    onPartnerFacts: (partnerFacts) => win.webContents.send('partnerFacts', partnerFacts),
    sessionDir: join(app.getPath('userData'), 'sessions'),
    profileFile: join(app.getPath('userData'), 'profile.json'),
    mistakeBank: join(app.getPath('userData'), 'mistakes.json'),
  })
  closeEngine = () => engine.close()
  // The window opens at once. The first turn waits until the services answer.
  const ready = Promise.all(
    SERVICES.map((s) =>
      startService(s).then(
        (c) => {
          if (c) started.push(c)
          if (s.name === 'AivisSpeech') void engine.warmUp() // does not wait for the other services
        },
        (e: Error) => engine.note(e.message),
      ),
    ),
  )
  // The greeting runs once per launch. A window reload only gets the transcript again.
  const greeted = ready.then(() => engine.start())
  ipcMain.handle('start', () => greeted.then(() => win.webContents.send('transcript', engine.transcript)))
  ipcMain.handle('say', (_e, text: string) => engine.say(text))
  ipcMain.handle('hear', (_e, samples: Float32Array) => engine.hear(samples))
  ipcMain.handle('cancelSilence', () => engine.cancelSilence())
  ipcMain.handle('translate', (_e, i: number) => engine.translate(i))
  ipcMain.handle('furigana', (_e, i: number) => engine.furigana(i))
  ipcMain.handle('settings', () => settings)
  ipcMain.handle('partnerName', () => engine.partnerName)
  ipcMain.handle('facts', () => engine.facts)
  ipcMain.handle('editFact', (_e, id: string, to: string) => engine.editFact(id, to))
  ipcMain.handle('deleteFact', (_e, id: string) => engine.deleteFact(id))
  ipcMain.handle('partnerFacts', () => engine.partnerFacts)
  ipcMain.handle('editPartnerFact', (_e, id: string, to: string) => engine.editPartnerFact(id, to))
  ipcMain.handle('deletePartnerFact', (_e, id: string) => engine.deletePartnerFact(id))
  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else win.loadFile(join(__dirname, '../renderer/index.html'))
})

app.on('window-all-closed', () => app.quit())
