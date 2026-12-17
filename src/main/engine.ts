export type Line = { role: 'partner' | 'user' | 'error'; text: string }

type Opts = { ollamaUrl: string; model: string; voice?: { url: string; name: string } }

const SYSTEM =
  'あなたは日本語の会話パートナーです。N5からN4の簡単な日本語で、短く答えて、もっと詳しく聞いてください。相手の丁寧さ（です・ます／くだけた形）に合わせてください。絵文字とマークダウンは使わないでください。'
const GREET = 'まず、短いあいさつと、やさしい質問を一つだけしてください。'

// Headless turn engine. Text in, transcript out. Model service errors become transcript lines.
export class TurnEngine {
  transcript: Line[] = []
  audio: Uint8Array | null = null // WAV of the last partner reply, null if not spoken
  constructor(private o: Opts) {}

  start() {
    return this.reply([{ role: 'user', content: GREET }])
  }

  async say(text: string) {
    this.transcript.push({ role: 'user', text })
    await this.reply(this.history())
  }

  private history() {
    return this.transcript
      .filter((l) => l.role !== 'error')
      .map((l) => ({ role: l.role === 'user' ? 'user' : 'assistant', content: l.text }))
  }

  private async reply(messages: { role: string; content: string }[]) {
    this.audio = null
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
      this.transcript.push({ role: 'partner', text })
      await this.speak(text)
    } catch (e) {
      this.transcript.push({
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
      if (!sp) throw new Error(`voice "${v.name}" not installed. Available: ${speakers.map((s) => s.name).join(', ')}`)
      const id = sp.styles[0].id
      const q = await fetch(`${v.url}/audio_query?speaker=${id}&text=${encodeURIComponent(text)}`, { method: 'POST' })
      if (!q.ok) throw new Error(`HTTP ${q.status}`)
      const w = await fetch(`${v.url}/synthesis?speaker=${id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: await q.text() })
      if (!w.ok) throw new Error(`HTTP ${w.status}`)
      this.audio = new Uint8Array(await w.arrayBuffer())
    } catch (e) {
      this.transcript.push({
        role: 'error',
        text: `AivisSpeech voice failed at ${v.url} (${(e as Error).message}). Start AivisSpeech and try again.`,
      })
    }
  }
}
