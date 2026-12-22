// Measures the reply time (issue #43): the real TurnEngine with the real Ollama, whisper.cpp and AivisSpeech.
// Run: node bench/reply_time.mjs [--pauses] [--bench <folder with bin/ and models/>] [--dir <output folder>]
// --pauses waits between turns as in a real talk: the partner voice plays, then the learner speaks for 3 s.
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { freemem } from 'node:os'
import { join } from 'node:path'
import { runnerImport } from 'vite'

const here = import.meta.dirname
const arg = (name, d) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : d)
const bench = arg('--bench', here)
const dir = arg('--dir', join(here, 'results', 'reply-time'))
const pauses = process.argv.includes('--pauses')
const load = async (f) => (await runnerImport(join(here, '../src/main', f), { configFile: false, logLevel: 'error' })).module
const { TurnEngine } = await load('engine.ts')
const { startService, stopService } = await load('services.ts')
const { DEFAULTS } = await load('settings.ts')

const FRAME = 96 // ms per voice detection frame
const WAIT = Math.floor(DEFAULTS.endOfTurnMs / FRAME) * FRAME // end-of-turn wait: it lives in the window, so it is added, not measured
const INPUT_VOICE = 'まお' // the "learner"; the partner speaks with the default voice
// The first line is the cold one. Some lines have learner mistakes on purpose.
const LINES = [
  'はい、元気です。今日は朝から日本語を勉強しました。',
  '昨日、友達と一緒に映画を見に行きました。',
  '私は毎朝、七時に起きて、コーヒーを飲みます。',
  '週末は家でゆっくり休みたいと思っています。',
  '先週、犬が病気になって、とても悲しかったです。',
  '日本の食べ物の中で、ラーメンが一番好きです。',
  '来年の春に、京都へ旅行に行くつもりです。',
  '仕事が忙しいから、あまり運動していないんだ。',
  '兄は東京で働いていますが、私は大学生です。',
  '駅の前に新しい喫茶店ができたよ。もう行った？',
  '昨日の夜は、雨が降って、とても寒いでした。',
  '漢字は難しいですけど、毎日少しずつ覚えています。',
  '音楽を聞くのが好きで、時々ギターを弾きます。',
]

const programs = join(process.env.LOCALAPPDATA ?? '', 'Programs')
const aivisDir = join(programs, 'AivisSpeech', 'AivisSpeech', 'AivisSpeech-Engine')
const whisperDir = join(bench, 'bin', 'whispercpp', 'Release')
const URLS = { ollama: 'http://127.0.0.1:11434', voice: 'http://127.0.0.1:10101', whisper: 'http://127.0.0.1:8080' }
// The same commands as src/main/index.ts.
const AIVIS = { name: 'AivisSpeech', url: URLS.voice, cmd: join(aivisDir, 'run.exe'), cwd: aivisDir }
const SERVICES = [
  { name: 'Ollama', url: URLS.ollama, cmd: join(programs, 'Ollama', 'ollama.exe'), args: ['serve'] },
  AIVIS,
  {
    name: 'whisper.cpp',
    url: URLS.whisper,
    cmd: join(whisperDir, 'whisper-server.exe'),
    args: ['-m', join(bench, 'models', 'ggml-large-v3-turbo-q8_0.bin'), '--host', '127.0.0.1', '--port', '8080', '-l', 'ja'],
    cwd: whisperDir,
  },
]
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const wavMs = (w) => ((w.length - 44) / Buffer.from(w).readUInt32LE(28)) * 1000
const started = []
const start = async (s) => {
  const child = await startService(s)
  if (child) started.push(child), console.log(`started ${s.name}, PID ${child.pid}`)
  else console.log(`${s.name} was already running`)
}
const stopAll = async () => {
  for (const c of started.splice(0)) await stopService(c), console.log(`stopped PID ${c.pid}`)
}

// Synthetic input: AivisSpeech reads the lines once. Then it stops, so the voice is not loaded at the measured launch.
async function makeInput() {
  const file = join(dir, 'input.json')
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf-8'))
  await start(AIVIS)
  const speakers = await (await fetch(`${URLS.voice}/speakers`)).json()
  const id = speakers.find((s) => s.name === INPUT_VOICE).styles[0].id
  const input = []
  for (const text of LINES) {
    const q = await (await fetch(`${URLS.voice}/audio_query?speaker=${id}&text=${encodeURIComponent(text)}`, { method: 'POST' })).json()
    Object.assign(q, { outputSamplingRate: 16000, outputStereo: false })
    const w = await fetch(`${URLS.voice}/synthesis?speaker=${id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(q) })
    input.push({ text, wav: Buffer.from(await w.arrayBuffer()).toString('base64') })
  }
  writeFileSync(file, JSON.stringify(input))
  await stopAll()
  await sleep(2000)
  return input
}

// Voice detection sends the speech with 768 ms before it and the end-of-turn wait after it.
function samples(b64) {
  const pcm = Buffer.from(b64, 'base64').subarray(44)
  const pad = (768 * 16000) / 1000
  const out = new Float32Array(pad + pcm.length / 2 + (WAIT * 16000) / 1000)
  for (let i = 0; i < pcm.length / 2; i++) out[pad + i] = pcm.readInt16LE(i * 2) / 32768
  return out
}

// Every request the engine makes, with its start and answer time.
const calls = []
let open = 0
const realFetch = globalThis.fetch
globalThis.fetch = async (url, init) => {
  const c = { url: String(url), stream: /"stream":true/.test(init?.body ?? ''), t: performance.now() }
  calls.push(c)
  open++
  try {
    return await realFetch(url, init)
  } finally {
    c.done = performance.now()
    open--
  }
}
// The turn is over when no request runs any more: the voice, the draft card and a possible fact extraction.
async function idle() {
  for (let quiet = 0; quiet < 5; quiet = open ? 0 : quiet + 1) await sleep(50)
}

const median = (a) => {
  const s = [...a].sort((x, y) => x - y)
  return (s[Math.floor((s.length - 1) / 2)] + s[Math.ceil((s.length - 1) / 2)]) / 2
}

let engine
let gpu
try {
  mkdirSync(dir, { recursive: true })
  const input = await makeInput()
  const models = (await (await fetch(`${URLS.ollama}/api/ps`).catch(() => null))?.json())?.models ?? []
  if (models.length) throw new Error(`Ollama has a model loaded (${models.map((m) => m.name)}): the launch is not cold`)

  const memory = [] // { t, mb }: total graphics memory, all programs
  gpu = spawn('nvidia-smi', ['--query-gpu=memory.used', '--format=csv,noheader,nounits', '-lms', '250'])
  gpu.stdout.on('data', (d) => String(d).trim().split(/\s+/).forEach((mb) => memory.push({ t: performance.now(), mb: Number(mb) })))
  await sleep(3000)
  const baseline = median(memory.map((m) => m.mb))
  const freeBefore = Math.round(freemem() / 2 ** 20)
  let freeMin = freeBefore
  const ram = setInterval(() => (freeMin = Math.min(freeMin, Math.round(freemem() / 2 ** 20))), 250)

  // Launch, in the same order as src/main/index.ts.
  const audio = []
  const run = join(dir, new Date().toISOString().replace(/[:.]/g, '-'))
  mkdirSync(run)
  const launch = performance.now()
  engine = new TurnEngine({
    ollamaUrl: URLS.ollama,
    model: 'gemma4:e4b',
    voice: { url: URLS.voice, name: DEFAULTS.voice },
    whisperUrl: URLS.whisper,
    onAudio: (wav) => audio.push({ t: performance.now(), ms: wavMs(wav) }),
    sessionDir: join(run, 'sessions'),
    profileFile: join(run, 'profile.json'),
    mistakeBank: join(run, 'mistakes.json'),
  })
  let warm
  await Promise.all(SERVICES.map((s) => start(s).then(() => { if (s === AIVIS) warm = engine.warmUp().then(() => performance.now()) })))
  const servicesUp = performance.now()
  await engine.start()
  const cold = {
    servicesUp: servicesUp - launch,
    reactionsReady: (await warm) - launch,
    greetingAudio: audio[0]?.t - launch, // the greeting is the first audio: reactions play only after a spoken line
    errors: engine.transcript.filter((l) => l.role === 'error').map((l) => l.text), // without a greeting, the first line loads the model
  }
  await idle()

  const turns = []
  for (const { text, wav } of input) {
    if (pauses) await sleep(Math.max(0, audio.reduce((end, a) => Math.max(end, a.t) + a.ms, 0) - performance.now()) + 3000)
    const s = samples(wav)
    const [firstCall, firstAudio, firstLine] = [calls.length, audio.length, engine.transcript.length]
    const freeMb = Math.round(freemem() / 2 ** 20) // low free RAM makes every step slower
    const t0 = performance.now()
    await engine.hear(s)
    await idle()
    const mine = calls.slice(firstCall)
    const stt = mine.find((c) => c.url.includes('/inference')).done
    const chat = mine.find((c) => c.stream)?.t
    const voice = mine.find((c) => c.url.startsWith(URLS.voice))?.t // the first sentence is complete
    const sounds = audio.slice(firstAudio)
    const reaction = sounds.find((a) => a.t <= chat)
    const reply = sounds.find((a) => a.t > chat)
    const lines = engine.transcript.slice(firstLine)
    turns.push({
      said: text,
      freeMb,
      heard: lines.find((l) => l.role === 'user')?.text,
      reply: lines.find((l) => l.role === 'partner')?.text,
      card: lines.find((l) => l.role === 'user')?.card?.tag,
      errors: lines.filter((l) => l.role === 'error').map((l) => l.text),
      speechMs: (Buffer.from(wav, 'base64').length - 44) / 32,
      reaction: reaction?.t - t0,
      // The window plays the reply after the reaction, so a long reaction can hold it back.
      replyAudio: Math.max(reply?.t, reaction ? reaction.t + reaction.ms : 0) - t0,
      stt: stt - t0,
      sentence: voice - stt,
      voice: reply?.t - voice,
    })
  }
  clearInterval(ram)
  const peak = Math.max(...memory.map((m) => m.mb))

  const col = (k) => turns.slice(1).map((t) => t[k])
  const stats = Object.fromEntries(
    ['reaction', 'replyAudio', 'stt', 'sentence', 'voice', 'speechMs'].map((k) => [k, [median(col(k)), Math.min(...col(k)), Math.max(...col(k))].map(Math.round)]),
  )
  const s = (ms) => (ms / 1000).toFixed(2)
  const row = (name, [m, lo, hi], add = 0) => console.log(`${name.padEnd(34)} ${s(m + add)}  (${s(lo + add)} to ${s(hi + add)})`)
  turns.forEach((t, i) => {
    console.log(`${i ? i : 'cold'}. said  ${t.said}\n   heard ${t.heard}\n   reply ${t.reply?.replace(/\n/g, ' ')}  [card: ${t.card}] ${t.errors.join(' ')}`)
    console.log(`   reaction ${s(t.reaction)}, reply ${s(t.replyAudio)} = recognition ${s(t.stt)} + sentence ${s(t.sentence)} + voice ${s(t.voice)}; speech ${s(t.speechMs)}, free RAM ${t.freeMb} MiB`)
  })
  console.log(`\nMedian (min to max), seconds, ${turns.length - 1} turns${pauses ? ', with pauses' : ''}`)
  row('Speech recognition', stats.stt)
  row('First sentence of the reply', stats.sentence)
  row('Voice for the first sentence', stats.voice)
  row('hear() to the reaction', stats.reaction)
  row('hear() to the reply', stats.replyAudio)
  row(`End of speech to the reaction (+${WAIT} ms)`, stats.reaction, WAIT)
  row(`End of speech to the reply (+${WAIT} ms)`, stats.replyAudio, WAIT)
  console.log(`Cold launch: services up ${s(cold.servicesUp)}, reactions ready ${s(cold.reactionsReady)}, greeting audio ${cold.greetingAudio ? s(cold.greetingAudio) : 'none'} ${cold.errors.join(' ')}`)
  console.log(`First spoken line: reaction ${s(turns[0].reaction + WAIT)}, reply ${s(turns[0].replyAudio + WAIT)} (with the wait)`)
  console.log(`Graphics memory: peak ${peak} MiB in total, ${baseline} MiB from other programs before the launch, limit 7168 MiB`)
  console.log(`Free RAM: ${freeBefore} MiB before the launch, ${freeMin} MiB at the lowest point`)
  writeFileSync(join(run, 'result.json'), JSON.stringify({ pauses, waitMs: WAIT, cold, stats, baseline, peak, freeBefore, freeMin, turns }, null, 2))
  console.log(`Saved ${join(run, 'result.json')}`)
} finally {
  gpu?.kill()
  await engine?.close() // unloads the model
  await stopAll()
}
process.exit()
