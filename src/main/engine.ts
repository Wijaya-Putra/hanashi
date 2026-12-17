export type Line = { role: 'partner' | 'user' | 'error'; text: string }

class VoiceNotFound extends Error {}

type Opts = {
  ollamaUrl: string
  model: string
  voice?: { url: string; name: string }
  onChange?: (transcript: Line[]) => void // transcript changed: show it now
  onAudio?: (wav: Uint8Array) => void // one WAV per sentence, in order
}

const SYSTEM =
  'あなたは日本語の会話パートナーです。N5からN4の簡単な日本語で、短く答えて、もっと詳しく聞いてください。相手の丁寧さ（です・ます／くだけた形）に合わせてください。絵文字とマークダウンは使わないでください。'
const GREET = 'まず、短いあいさつと、やさしい質問を一つだけしてください。'

// Headless turn engine. Text in, transcript out. Model service errors become transcript lines.
export class TurnEngine {
  transcript: Line[] = []
  constructor(private o: Opts) {}

  start() {
    return this.reply([{ role: 'user', content: GREET }])
  }

  async say(text: string) {
    this.push({ role: 'user', text })
    await this.reply(this.history())
  }

  note(text: string) {
    this.push({ role: 'error', text })
  }

  private push(l: Line) {
    this.transcript.push(l)
    this.o.onChange?.([...this.transcript])
  }

  private history() {
    return this.transcript
      .filter((l) => l.role !== 'error')
      .map((l) => ({ role: l.role === 'user' ? 'user' : 'assistant', content: l.text }))
  }

  private async reply(messages: { role: string; content: string }[]) {
    try {
      const r = await fetch(`${this.o.ollamaUrl}/api/chat`, {
        method: 'POST',
        body: JSON.stringify({
          model: this.o.model,
          stream: false,
          think: false,
          options: { num_ctx: 4096 },
          messages: [{ role: 'system', content: SYSTEM }, ...messages],
        }),
      })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      const text = ((await r.json()) as { message: { content: string } }).message.content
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
