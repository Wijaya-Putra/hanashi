import { useEffect, useRef, useState } from 'react'
import { MicVAD } from '@ricky0123/vad-web'
import { createRoot } from 'react-dom/client'
import './style.css'
import type { Line } from '../main/engine'
const api = (window as unknown as {
  hanashi: {
    start(): Promise<void>
    say(t: string): Promise<void>
    hear(samples: Float32Array): Promise<void>
    listening(): Promise<void>
    translate(i: number): Promise<void>
    furigana(i: number): Promise<void>
    settings(): Promise<{ pushToTalk: string }>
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
  const [mic, setMic] = useState('')
  const [held, setHeld] = useState(false) // push-to-talk key is down: the microphone is on
  const busyRef = useRef(true) // the voice callback needs the current value, not the first render's
  const [furigana, setFurigana] = useState(false)
  const asked = useRef(new Set<number>()) // lines already sent for readings

  // With the switch on, each line with kanji gets its readings once.
  useEffect(() => {
    if (!furigana) return
    lines.forEach((l, i) => {
      if (l.role === 'error' || l.ruby || asked.current.has(i)) return
      asked.current.add(i)
      void api.furigana(i)
    })
  }, [furigana, lines])

  // One turn at a time: speech or typing during a reply is ignored.
  async function turn(run: () => Promise<void>) {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    try {
      await run()
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  useEffect(() => {
    api.onTranscript(setLines)
    api.onAudio(enqueue)
    api.start().then(() => ((busyRef.current = false), setBusy(false)))
    // Headphones only: the partner voice must not reach the microphone.
    api.settings().then(async ({ pushToTalk }) => {
      let vad: MicVAD
      try {
        vad = await MicVAD.new({
          // Full URL: a relative path resolves against the bundled library module, not the page.
          baseAssetPath: new URL('vad/', location.href).href,
          onnxWASMBasePath: new URL('vad/', location.href).href,
          startOnLoad: !pushToTalk,
          submitUserSpeechOnPause: true, // releasing the push-to-talk key ends the turn
          ...(pushToTalk && { redemptionMs: 600_000, minSpeechMs: 0 }), // with the key, only its release ends the turn
          onSpeechStart: () => void api.listening(), // a long answer must not get an easier question in the middle
          onSpeechEnd: (samples) => turn(() => api.hear(samples)),
        })
      } catch (e) {
        return setMic(`Microphone is not available (${(e as Error).message}). Typing still works.`)
      }
      if (!pushToTalk) return setMic('🎤 Listening (headphones only)')
      setMic(`🎤 Hold ${pushToTalk} to talk (headphones only)`)
      addEventListener('keydown', (e) => e.code === pushToTalk && !e.repeat && (setHeld(true), vad.start()))
      addEventListener('keyup', (e) => e.code === pushToTalk && (setHeld(false), vad.pause()))
    })
  }, [])

  function send() {
    const t = text.trim()
    if (!t || busy) return
    setText('')
    turn(() => api.say(t))
  }

  return (
    <div className="flex h-screen flex-col gap-2 p-4">
      <label className="self-end text-sm text-gray-500">
        <input type="checkbox" checked={furigana} onChange={(e) => setFurigana(e.target.checked)} /> Furigana
      </label>
      <div className="flex-1 space-y-2 overflow-y-auto">
        {lines.map((l, i) => (
          <div key={i}>
            <p className={l.role === 'user' ? 'text-right' : l.role === 'error' ? 'text-red-600' : ''}>
              {furigana && l.ruby
                ? l.ruby.map((p, j) => (p.reading ? <ruby key={j}>{p.text}<rt>{p.reading}</rt></ruby> : p.text))
                : l.text}
              {l.role === 'partner' && !l.translation && (
                <button className="ml-2 text-xs text-blue-600" onClick={() => api.translate(i)}>
                  Translate
                </button>
              )}
            </p>
            {l.translation && <p className="text-sm text-gray-500">{l.translation}</p>}
            {l.card && (
              <div className="ml-auto mt-1 max-w-md rounded border border-dashed bg-gray-50 p-2 text-sm">
                <p className="text-xs uppercase text-gray-400">Draft · {l.card.tag}</p>
                {l.card.tag === 'OK' ? (
                  <p className="text-green-700">✓ {l.text}</p>
                ) : (
                  <>
                    <p className="text-gray-500 line-through">{l.text}</p>
                    <p className="text-green-700">{l.card.fixed}</p>
                  </>
                )}
                <p className="text-gray-600">{l.card.note}</p>
              </div>
            )}
          </div>
        ))}
        {busy && <p className="text-gray-400">…</p>}
      </div>
      {held ? (
        <p className="animate-pulse text-sm font-bold text-red-600">🔴 Listening… release to send</p>
      ) : (
        mic && <p className={mic.startsWith('🎤') ? 'text-sm text-gray-500' : 'text-sm text-red-600'}>{mic}</p>
      )}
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
