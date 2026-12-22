import { app, BrowserWindow, dialog, ipcMain, protocol, shell, type OpenDialogOptions } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Avatar, AvatarImages, AvatarMotions, AvatarSlot } from './avatar'
import { addImage, deleteImages, deleteModels, hasCore, importCore, importModel, readModelFile, serveAvatar } from './avatarFiles'
import { TurnEngine } from './engine'
import type { Settings } from './settings'
import { loadSettings, saveSettings } from './settingsFile'
import { serviceStatus, startService, stopService, Service } from './services'
import type { ChildProcess } from 'node:child_process'

app.disableHardwareAcceleration() // saves VRAM for the models

// The window reads the avatar files through this scheme. Electron allows this call only once, before the app is ready: add other schemes to this list.
protocol.registerSchemesAsPrivileged([{ scheme: 'avatar', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }])

// Setting file: <userData>/settings.json, read again at each session start, so a change applies from the next session ("furiganaOnStart": from the next launch). "voice" is an AivisSpeech speaker name.
// "pushToTalk" is an optional key code (for example "F2"); empty means voice detection alone ends a turn.
const settingsFile = () => join(app.getPath('userData'), 'settings.json')

// Services the app starts when they are down. Paths are the per-user install folders.
const programs = join(process.env.LOCALAPPDATA ?? '', 'Programs')
// Ollama may live on D: to save space on C:; otherwise use its default install folder.
const ollamaExe = ['D:\\Ollama\\ollama.exe', join(programs, 'Ollama', 'ollama.exe')].find(existsSync) ?? 'ollama'
const aivisDir = join(programs, 'AivisSpeech', 'AivisSpeech', 'AivisSpeech-Engine')
// shortcut: whisper.cpp runs from the milestone 1 bench folder (dev only); move it when the app is packaged.
const whisperDir = join(app.getAppPath(), 'bench', 'bin', 'whispercpp', 'Release')
const whisperModel = join(app.getAppPath(), 'bench', 'models', 'ggml-large-v3-turbo-q8_0.bin')
const SERVICES: Service[] = [
  { name: 'Ollama', url: 'http://127.0.0.1:11434', cmd: ollamaExe, args: ['serve'] },
  { name: 'AivisSpeech', url: 'http://127.0.0.1:10101', cmd: join(aivisDir, 'run.exe'), cwd: aivisDir },
  {
    name: 'whisper.cpp',
    url: 'http://127.0.0.1:8080',
    cmd: join(whisperDir, 'whisper-server.exe'),
    args: ['-m', whisperModel, '--host', '127.0.0.1', '--port', '8080', '-l', 'ja'],
    cwd: whisperDir,
  },
]
const avatarDir = () => join(app.getPath('userData'), 'avatar')
const oldImages: string[] = [] // replaced or removed, but the partner panel can still show them until the next session
const oldModels: string[] = []
function deleteOldFiles() {
  const { avatarImages, avatarModel } = loadSettings(settingsFile())
  deleteImages(avatarDir(), oldImages.splice(0), Object.values(avatarImages))
  deleteModels(avatarDir(), oldModels.splice(0), avatarModel)
}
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
  deleteOldFiles()
  started.splice(0).forEach((c) => void stopService(c)) // stops only what this app started
})

app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    webPreferences: { preload: join(__dirname, '../preload/index.js') },
  })
  protocol.handle('avatar', (request) => serveAvatar(avatarDir(), request))
  const settings = () => loadSettings(settingsFile())
  const readAvatar = (): Avatar => {
    const { avatar, avatarImages, avatarModel, avatarMotions } = settings()
    return { kind: avatar, avatarImages, avatarModel, avatarMotions }
  }
  let avatar = readAvatar() // what the partner panel shows; a change applies at the next session start
  // The close work runs after the window is gone.
  const send = (channel: string, ...args: unknown[]) => void (win.isDestroyed() || win.webContents.send(channel, ...args))
  const engine = new TurnEngine({
    ollamaUrl: 'http://127.0.0.1:11434',
    model: () => settings().model,
    voice: () => ({ url: 'http://127.0.0.1:10101', name: settings().voice }),
    whisperUrl: 'http://127.0.0.1:8080',
    silenceMs: () => settings().checkInMs,
    personality: () => settings().personality,
    onPartnerName: (name) => send('partnerName', name),
    onChange: (t) => send('transcript', t),
    onAudio: (wav, mood) => send('audio', wav, mood),
    onStopAudio: () => send('stopAudio'),
    onWriting: (on) => send('writing', on),
    onSession: (state) => {
      if (state === 'on') {
        send('avatar', (avatar = readAvatar()))
        deleteOldFiles()
      }
      send('session', state)
    },
    onFacts: (facts, added) => send('facts', facts, added),
    onPartnerFacts: (partnerFacts) => send('partnerFacts', partnerFacts),
    sessionDir: join(app.getPath('userData'), 'sessions'),
    profileFile: join(app.getPath('userData'), 'profile.json'),
    mistakeBank: join(app.getPath('userData'), 'mistakes.json'),
  })
  closeEngine = () => engine.close()
  // The window opens at once. A session waits until the services answer.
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
  ipcMain.handle('start', () => ready.then(() => engine.start()))
  ipcMain.handle('end', () => engine.end())
  // A window that opens or reloads asks for the state and the transcript so far.
  ipcMain.handle('session', () => (send('transcript', engine.transcript), engine.session))
  ipcMain.handle('say', (_e, text: string) => engine.say(text))
  ipcMain.handle('hear', (_e, samples: Float32Array) => engine.hear(samples))
  ipcMain.handle('ready', () => ready) // answers when the services do
  ipcMain.handle('mute', (_e, on: boolean) => engine.mute(on))
  ipcMain.handle('cancelSilence', () => engine.cancelSilence())
  ipcMain.handle('resumeSilence', () => engine.resumeSilence())
  ipcMain.handle('translate', (_e, i: number) => engine.translate(i))
  ipcMain.handle('furigana', (_e, i: number) => engine.furigana(i))
  ipcMain.handle('settings', settings)
  ipcMain.handle('saveSettings', (_e, changes: Partial<Settings>) => saveSettings(settingsFile(), changes))
  ipcMain.handle('avatar', () => avatar)
  // Copies the image, or removes it when there are no bytes. Returns all images of the settings.
  ipcMain.handle('setAvatarImage', (_e, slot: AvatarSlot, bytes?: Uint8Array) => {
    const avatarImages: AvatarImages = { ...settings().avatarImages }
    const old = avatarImages[slot]
    delete avatarImages[slot]
    if (bytes) avatarImages[slot] = addImage(avatarDir(), slot, bytes)
    saveSettings(settingsFile(), { avatarImages })
    if (old) oldImages.push(old)
    return avatarImages
  })
  ipcMain.handle('live2d', () => ({ core: hasCore(avatarDir()), model: readModelFile(avatarDir(), settings().avatarModel) }))
  const choose = async (options: OpenDialogOptions) => (await dialog.showOpenDialog(win, options)).filePaths[0] // undefined: the learner cancelled
  ipcMain.handle('importCore', async () => {
    const file = await choose({ title: 'Import live2dcubismcore.min.js', properties: ['openFile'], filters: [{ name: 'Live2D Cubism Core', extensions: ['js'] }] })
    if (file) await importCore(avatarDir(), file)
  })
  // Copies the model and returns the changed settings. The motions of the old model do not fit the new one.
  ipcMain.handle('importModel', async () => {
    const folder = await choose({ title: 'Choose the folder with the .model3.json file', properties: ['openDirectory'] })
    if (!folder) return undefined
    const avatarModel = await importModel(avatarDir(), folder)
    const idle = readModelFile(avatarDir(), avatarModel)?.motions.find((m) => /^idle/i.test(m.group))
    const avatarMotions: AvatarMotions = idle ? { listening: { group: idle.group, no: idle.no } } : {}
    const old = settings().avatarModel
    saveSettings(settingsFile(), { avatarModel, avatarMotions })
    if (old) oldModels.push(old)
    return { avatarModel, avatarMotions }
  })
  ipcMain.handle('voices', () => engine.voices())
  ipcMain.handle('previewVoice', (_e, name: string) => engine.previewVoice(name))
  ipcMain.handle('models', () => engine.models())
  ipcMain.handle('whisperStatus', () => serviceStatus(SERVICES.find((s) => s.name === 'whisper.cpp')!, [whisperModel]))
  ipcMain.handle('openDataFolder', async () => {
    const error = await shell.openPath(app.getPath('userData'))
    if (error) throw new Error(error)
  })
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
