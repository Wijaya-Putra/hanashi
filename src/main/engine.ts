export type Line = { role: 'partner' | 'user' | 'error'; text: string }

type Opts = { ollamaUrl: string; model: string }

const SYSTEM =
  'あなたは日本語の会話パートナーです。N5からN4の簡単な日本語で、短く答えて、もっと詳しく聞いてください。相手の丁寧さ（です・ます／くだけた形）に合わせてください。絵文字と記号（**など）は使わないでください。'
const GREET = 'まず、短いあいさつと、やさしい質問を一つだけしてください。'

// Headless turn engine. Text in, transcript out. Model service errors become transcript lines.
export class TurnEngine {
  transcript: Line[] = []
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
      const text = ((await r.json()) as { message: { content: string } }).message.content.trim()
      this.transcript.push({ role: 'partner', text })
    } catch (e) {
      this.transcript.push({
        role: 'error',
        text: `Ollama is not reachable at ${this.o.ollamaUrl} (${(e as Error).message}). Start Ollama and try again.`,
      })
    }
  }
}
