import { useEffect, useRef, useState } from 'react'
import { MicVAD } from '@ricky0123/vad-web'
import { createRoot } from 'react-dom/client'
import './style.css'
import type { Line } from '../main/engine'
import { CONFIRM_SESSIONS, type Fact } from '../main/fact'
const api = (window as unknown as {
  hanashi: {
    start(): Promise<void>
    say(t: string): Promise<void>
    hear(samples: Float32Array): Promise<void>
    cancelSilence(): Promise<void>
    translate(i: number): Promise<void>
    furigana(i: number): Promise<void>
    settings(): Promise<{ pushToTalk: string }>
    onTranscript(cb: (t: Line[]) => void): void
    onAudio(cb: (wav: Uint8Array) => void): void
    facts(): Promise<Fact[]>
    editFact(id: string, to: string): Promise<void>
    deleteFact(id: string): Promise<void>
    onFacts(cb: (facts: Fact[], added: Fact[]) => void): void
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

// The fact line with an Edit button. Edit turns it into a text box: Enter saves, Escape keeps the old line.
// (Electron has no window.prompt.)
function FactText({ f, onEdit }: { f: Fact; onEdit?: () => void }) {
  const [draft, setDraft] = useState<string>()
  if (draft === undefined)
    return (
      <>
        {f.text}
        <button className="ml-2 text-xs text-blue-600" onClick={() => setDraft(f.text)}>
          Edit
        </button>
      </>
    )
  return (
    <input
      autoFocus
      className="rounded border px-1"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => setDraft(undefined)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setDraft(undefined)
        if (e.key !== 'Enter') return
        if (draft.trim() && draft !== f.text) (void api.editFact(f.id, draft), onEdit?.())
        setDraft(undefined)
      }}
    />
  )
}

function Memory({ facts, close }: { facts: Fact[]; close: () => void }) {
  return (
    <div className="flex h-screen flex-col gap-2 p-4">
      <button className="self-end text-sm text-blue-600" onClick={close}>
        Back to talk
      </button>
      <h1 className="font-bold">Memory ({facts.length} facts)</h1>
      <ul className="flex-1 space-y-2 overflow-y-auto">
        {facts.map((f) => (
          <li key={f.id} className="rounded border p-2">
            <p>
              <FactText f={f} /> {f.sessions < CONFIRM_SESSIONS && <span className="text-xs text-gray-400">unconfirmed</span>}
            </p>
            <p className="text-sm text-gray-500">「{f.quote}」</p>
            <button className="text-xs text-red-600" onClick={() => api.deleteFact(f.id)}>
              Delete
            </button>
          </li>
        ))}
        {!facts.length && <p className="text-gray-400">No facts yet.</p>}
      </ul>
    </div>
  )
}

function App() {
  const [facts, setFacts] = useState<Fact[]>([])
  const [notices, setNotices] = useState<Fact[]>([]) // new facts the user has not dismissed yet
  const [memory, setMemory] = useState(false)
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
    api.facts().then(setFacts)
    api.onFacts((f, added) => {
      setFacts(f)
      setNotices((n) => [...n.filter((x) => f.some((y) => y.id === x.id)), ...added])
    })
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
          onSpeechStart: () => void api.cancelSilence(), // a long answer must not get an easier question in the middle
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

  if (memory) return <Memory facts={facts} close={() => setMemory(false)} />
  const dismiss = (f: Fact) => setNotices((n) => n.filter((x) => x !== f))

  return (
    <div className="flex h-screen flex-col gap-2 p-4">
      <div className="flex justify-end gap-4 text-sm text-gray-500">
        <button className="text-blue-600" onClick={() => setMemory(true)}>
          Memory
        </button>
        <label>
          <input type="checkbox" checked={furigana} onChange={(e) => setFurigana(e.target.checked)} /> Furigana
        </label>
      </div>
      {notices.map((f) => (
        <div key={f.id} className="rounded border border-blue-200 bg-blue-50 p-2 text-sm">
          New fact: <FactText f={f} onEdit={() => dismiss(f)} /> <span className="text-gray-500">「{f.quote}」</span>
          <button className="ml-2 text-xs text-blue-600" onClick={() => (dismiss(f), api.deleteFact(f.id))}>
            Undo
          </button>
          <button className="ml-2 text-xs text-gray-400" onClick={() => dismiss(f)}>
            OK
          </button>
        </div>
      ))}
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
        onChange={(e) => (setText(e.target.value), void api.cancelSilence())} // a slow typist must not get an easier question
        onKeyDown={(e) => e.key === 'Enter' && send()}
        placeholder="日本語で入力..."
      />
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
