export type Card = { fixed: string; note: string; tag: string }
export type Ruby = { text: string; reading: string }[]
export type Line = { role: 'partner' | 'user' | 'error'; text: string; card?: Card; translation?: string; ruby?: Ruby }

class VoiceNotFound extends Error {}

type Opts = {
  ollamaUrl: string
  model: string
  voice?: { url: string; name: string }
  whisperUrl?: string
  onChange?: (transcript: Line[]) => void // transcript changed: show it now
  onAudio?: (wav: Uint8Array) => void // one WAV per sentence, in order
}

const SYSTEM =
  'あなたは日本語の会話パートナーです。N5からN4の簡単な日本語で、短く答えて、もっと詳しく聞いてください。相手の丁寧さ（です・ます／くだけた形）に合わせてください。絵文字とマークダウンは使わないでください。'
const GREET = 'まず、短いあいさつと、やさしい質問を一つだけしてください。'
const CORRECT =
  'You check one spoken Japanese sentence from an N5-N4 learner. Return JSON. "fixed": the corrected sentence, or the same sentence when it has no mistake. "note": one short English sentence about the fix. "tag": a short grammar tag in English (for example "particle は/が", "past tense"), or "OK" when there is no mistake. Casual forms (plain verbs, dropped particles, ね/よ, じゃない, ちゃう) are correct: never change them to polite forms. A missing 。 is not a mistake.'
const CARD_FORMAT = {
  type: 'object',
  properties: { fixed: { type: 'string' }, note: { type: 'string' }, tag: { type: 'string' } },
  required: ['fixed', 'note', 'tag'],
}
const TRANSLATE = 'Translate this Japanese line into natural English. Return only the English translation.'
const FURIGANA =
  'Split this Japanese line into parts, in order, so that the parts joined give the exact line. "reading": the hiragana reading for a part with kanji, or "" for a part without kanji. Return JSON.'
const RUBY_FORMAT = {
  type: 'object',
  properties: {
    parts: {
      type: 'array',
      items: { type: 'object', properties: { text: { type: 'string' }, reading: { type: 'string' } }, required: ['text', 'reading'] },
    },
  },
  required: ['parts'],
}

// Headless turn engine. Text in, transcript out. Model service errors become transcript lines.
export class TurnEngine {
  transcript: Line[] = []
  private pending: Line[] = [] // user lines that wait for a card
  private cardCall?: AbortController
  constructor(private o: Opts) {}

  start() {
    return this.reply([{ role: 'user', content: GREET }])
  }

  async say(text: string) {
    const line: Line = { role: 'user', text }
    this.push(line)
    this.pending.push(line)
    // The reply goes first. Ollama runs one request at a time, so a running card call stops and runs again later.
    this.cardCall?.abort()
    this.cardCall = undefined
    await this.reply(this.history())
    void this.correct()
  }

  // Speech in: 16 kHz mono samples from voice detection. The WAV stays in memory; no audio file is written.
  async hear(samples: Float32Array) {
    const form = new FormData()
    form.append('file', new Blob([wav(samples)], { type: 'audio/wav' }), 'speech.wav')
    form.append('language', 'ja')
    form.append('response_format', 'json')
    form.append('temperature', '0.0')
    let text: string
    try {
      const r = await fetch(`${this.o.whisperUrl}/inference`, { method: 'POST', body: form })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      text = ((await r.json()) as { text: string }).text.trim()
    } catch (e) {
      return this.note(`whisper.cpp is not reachable at ${this.o.whisperUrl} (${(e as Error).message}). Start whisper-server and try again.`)
    }
    if (text) await this.say(text)
  }

  // Translate-on-tap: one extra model call. The translation stays on the line and is not part of the talk history.
  async translate(i: number) {
    const line = this.transcript[i]
    if (!line || line.translation) return
    try {
      line.translation = (await this.chat([{ role: 'system', content: TRANSLATE }, { role: 'user', content: line.text }])).trim()
      this.o.onChange?.([...this.transcript])
    } catch (e) {
      this.note(`Ollama is not reachable at ${this.o.ollamaUrl} (${(e as Error).message}). Start Ollama and try again.`)
    }
  }

  // Furigana from the model: no dictionary dependency. A wrong split shows the plain line, not garbled text.
  // shortcut: readings come from the model and can be wrong; use a dictionary (kuromoji) if users see bad readings.
  async furigana(i: number) {
    const line = this.transcript[i]
    if (!line || line.ruby || !/\p{Script=Han}/u.test(line.text)) return
    try {
      const { parts } = JSON.parse(await this.chat([{ role: 'system', content: FURIGANA }, { role: 'user', content: line.text }], RUBY_FORMAT)) as { parts: Ruby }
      if (parts.map((p) => p.text).join('') !== line.text) return
      line.ruby = parts
      this.o.onChange?.([...this.transcript])
    } catch {
      // No readings for this line; the line text still shows.
    }
  }

  note(text: string) {
    this.push({ role: 'error', text })
  }

  private push(l: Line) {
    this.transcript.push(l)
    this.o.onChange?.([...this.transcript])
  }

  // Draft cards for the waiting user lines, oldest first. The next say() can stop it.
  private async correct() {
    if (this.cardCall) return
    const ctl = (this.cardCall = new AbortController())
    while (this.pending.length && !ctl.signal.aborted) {
      const line = this.pending[0]
      try {
        const messages = [{ role: 'system', content: CORRECT }, { role: 'user', content: line.text }]
        const card = JSON.parse(await this.chat(messages, CARD_FORMAT, ctl.signal)) as Card
        if (!card.fixed || !card.note || !card.tag) throw new Error('incomplete card')
        line.card = card
        this.o.onChange?.([...this.transcript])
      } catch {
        if (ctl.signal.aborted) return // the line stays in pending for the next run
        // Otherwise no card for this line. A down Ollama already shows as an error line from the reply.
      }
      this.pending.shift()
    }
    if (this.cardCall === ctl) this.cardCall = undefined
  }

  private async chat(messages: { role: string; content: string }[], format?: object, signal?: AbortSignal) {
    const r = await fetch(`${this.o.ollamaUrl}/api/chat`, {
      method: 'POST',
      signal,
      body: JSON.stringify({ model: this.o.model, stream: false, think: false, options: { num_ctx: 4096 }, format, messages }),
    })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    return ((await r.json()) as { message: { content: string } }).message.content
  }

  private history() {
    return this.transcript
      .filter((l) => l.role !== 'error')
      .map((l) => ({ role: l.role === 'user' ? 'user' : 'assistant', content: l.text }))
  }

  private async reply(messages: { role: string; content: string }[]) {
    try {
      const text = (await this.chat([{ role: 'system', content: SYSTEM }, ...messages]))
        .replace(/\p{Extended_Pictographic}|\uFE0F|[*#`]/gu, '') // emoji and markdown would be read aloud
        .trim()
      this.push({ role: 'partner', text })
      await this.speak(text)
    } catch (e) {
      this.push({
        role: 'error',
        text: `Ollama is not reachable at ${this.o.ollamaUrl} (${(e as Error).message}). Start Ollama and try again.`,
      })
    }
  }

  private async speak(text: string) {
    const v = this.o.voice
    if (!v) return
    try {
      const speakers = (await (await fetch(`${v.url}/speakers`)).json()) as { name: string; styles: { id: number }[] }[]
      const sp = speakers.find((s) => s.name === v.name)
      if (!sp) throw new VoiceNotFound(`voice "${v.name}" is not installed. Available: ${speakers.map((s) => s.name).join(', ')}`)
      const id = sp.styles[0].id
      // One request per sentence: the first sound starts after one sentence, not after the whole reply.
      for (const sentence of text.match(/[^。？！?!\n]+[。？！?!]?/g) ?? []) {
        if (!sentence.trim()) continue
        const q = await fetch(`${v.url}/audio_query?speaker=${id}&text=${encodeURIComponent(sentence)}`, { method: 'POST' })
        if (!q.ok) throw new Error(`HTTP ${q.status}`)
        const w = await fetch(`${v.url}/synthesis?speaker=${id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: await q.text() })
        if (!w.ok) throw new Error(`HTTP ${w.status}`)
        this.o.onAudio?.(new Uint8Array(await w.arrayBuffer()))
      }
    } catch (e) {
      this.push({
        role: 'error',
        text:
          e instanceof VoiceNotFound
            ? `AivisSpeech: ${e.message}. Change "voice" in settings.json and restart the app.`
            : `AivisSpeech voice failed at ${v.url} (${(e as Error).message}). Start AivisSpeech and try again.`,
      })
    }
  }
}

// 16-bit PCM WAV, 16 kHz mono: the format whisper.cpp reads without ffmpeg.
function wav(samples: Float32Array) {
  const b = Buffer.alloc(44 + samples.length * 2)
  b.write('RIFF', 0)
  b.writeUInt32LE(36 + samples.length * 2, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20) // PCM
  b.writeUInt16LE(1, 22) // mono
  b.writeUInt32LE(16000, 24)
  b.writeUInt32LE(32000, 28) // bytes per second
  b.writeUInt16LE(2, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(samples.length * 2, 40)
  samples.forEach((x, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x)) * 32767), 44 + i * 2))
  return b
}
