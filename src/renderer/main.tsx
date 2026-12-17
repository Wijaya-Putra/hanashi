import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './style.css'

type Line = { role: 'partner' | 'user' | 'error'; text: string }
const api = (window as unknown as {
  hanashi: {
    start(): Promise<void>
    say(t: string): Promise<void>
    onTranscript(cb: (t: Line[]) => void): void
    onAudio(cb: (wav: Uint8Array) => void): void
  }
}).hanashi

// Play sentences one after the other, in arrival order.
let queue: Promise<unknown> = Promise.resolve()
function enqueue(wav: Uint8Array) {
  queue = queue.then(
    () =>
      new Promise<void>((done) => {
        const a = new Audio(URL.createObjectURL(new Blob([wav as BlobPart], { type: 'audio/wav' })))
        a.onended = a.onerror = () => done()
        a.play().catch(() => done())
      }),
  )
}

function App() {
  const [lines, setLines] = useState<Line[]>([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(true)

  useEffect(() => {
    api.onTranscript(setLines)
    api.onAudio(enqueue)
    api.start().then(() => setBusy(false))
  }, [])

  async function send() {
    const t = text.trim()
    if (!t || busy) return
    setText('')
    setBusy(true)
    await api.say(t)
    setBusy(false)
  }

  return (
    <div className="flex h-screen flex-col gap-2 p-4">
      <div className="flex-1 space-y-2 overflow-y-auto">
        {lines.map((l, i) => (
          <p key={i} className={l.role === 'user' ? 'text-right' : l.role === 'error' ? 'text-red-600' : ''}>
            {l.text}
          </p>
        ))}
        {busy && <p className="text-gray-400">…</p>}
      </div>
      <input
        className="rounded border p-2"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && send()}
        placeholder="日本語で入力..."
      />
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
