import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './style.css'

type Line = { role: 'partner' | 'user' | 'error'; text: string }
const api = (window as unknown as { hanashi: { start(): Promise<Line[]>; say(t: string): Promise<Line[]> } }).hanashi

function App() {
  const [lines, setLines] = useState<Line[]>([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(true)

  useEffect(() => {
    api.start().then((t) => (setLines(t), setBusy(false)))
  }, [])

  async function send() {
    const t = text.trim()
    if (!t || busy) return
    setText('')
    setLines((l) => [...l, { role: 'user', text: t }])
    setBusy(true)
    setLines(await api.say(t))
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
