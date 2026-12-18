import { useEffect, useRef, useState, type ReactNode } from 'react'
import { MicVAD } from '@ricky0123/vad-web'
import { createRoot } from 'react-dom/client'
import './style.css'
import type { Line } from '../main/engine'
import { CONFIRM_SESSIONS, type Fact } from '../main/fact'
import { errorTitle } from './errorTitle'
const api = (window as unknown as {
  hanashi: {
    start(): Promise<void>
    say(t: string): Promise<void>
    hear(samples: Float32Array): Promise<void>
    cancelSilence(): Promise<void>
    translate(i: number): Promise<void>
    furigana(i: number): Promise<void>
    settings(): Promise<{ pushToTalk: string; voice: string }>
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

// Buttons, not links: the app has no routing.
function Sidebar({ memory, go }: { memory: boolean; go: (memory: boolean) => void }) {
  const link = (active: boolean) =>
    `flex min-h-11 items-center gap-2.5 rounded-lg px-3 py-2.5 text-left hover:text-red ${active ? 'bg-nav-active font-semibold' : ''}`
  return (
    <aside className="flex w-[232px] flex-none flex-col gap-7 border-r border-line px-[22px] py-7">
      <div className="flex items-center gap-2.5 font-mincho text-[20px]">
        <div className="flex size-9 items-center justify-center rounded-lg bg-ink text-paper">話</div>
        <div className="tracking-[0.02em]">Hanashi</div>
      </div>
      <nav aria-label="Main" className="flex flex-col gap-1">
        <button className={link(!memory)} aria-current={!memory ? 'page' : undefined} onClick={() => go(false)}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            <path d="M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3z" />
            <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
          </svg>
          Talk
        </button>
        <button className={link(memory)} aria-current={memory ? 'page' : undefined} onClick={() => go(true)}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            <path d="M4 5h16v14H4z" />
            <path d="M8 9h8M8 13h5" />
          </svg>
          Memory
        </button>
      </nav>
      <div className="mt-auto flex items-center gap-2 text-[12px] leading-normal text-muted">
        <span className="size-2 rounded-full bg-green" />
        All local · no audio saved
      </div>
    </aside>
  )
}

function Memory({ facts }: { facts: Fact[] }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2 p-4">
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
  const [shown, setShown] = useState(new Set<number>()) // partner lines with the translation open
  const [partner, setPartner] = useState('') // the voice name is the partner name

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
    api.settings().then((s) => setPartner(s.voice))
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

  const shell = (screen: ReactNode) => (
    <div className="flex h-screen bg-paper font-sans text-[14px] text-ink">
      <Sidebar memory={memory} go={setMemory} />
      {screen}
    </div>
  )
  if (memory) return shell(<Memory facts={facts} />)
  const dismiss = (f: Fact) => setNotices((n) => n.filter((x) => x !== f))

  return shell(
    <div className="flex min-w-0 flex-1 flex-col gap-2 p-4">
      <header className="flex items-center gap-5 border-b border-line pb-4">
        <h1 className="mr-auto text-[18px] font-semibold">Talk</h1>
        <button
          type="button"
          aria-pressed={furigana}
          onClick={() => setFurigana(!furigana)}
          className="flex min-h-11 items-center gap-2.5 rounded-[22px] border border-line bg-card px-3.5"
        >
          <span className="font-jp text-[13px]">ふりがな</span>
          <span className={`relative h-5 w-9 rounded-[10px] ${furigana ? 'bg-accent' : 'bg-switch-off'}`}>
            <span className={`absolute top-0.5 size-4 rounded-full bg-card ${furigana ? 'left-[18px]' : 'left-0.5'}`} />
          </span>
        </button>
      </header>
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
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-5 pt-7">
        <div className="mx-auto flex max-w-[780px] flex-col gap-[18px]">
        {lines.map((l, i) => {
          const jp = (
            <p className={`m-0 font-jp leading-[2] ${l.role === 'user' ? 'text-[19px]' : 'text-[20px]'}`} lang="ja">
              {furigana && l.ruby
                ? l.ruby.map((p, j) => (p.reading ? <ruby key={j}>{p.text}<rt>{p.reading}</rt></ruby> : p.text))
                : l.text}
            </p>
          )
          if (l.role === 'error')
            return (
              <div key={i} role="alert" className="flex max-w-[84%] gap-2.5 self-start rounded-xl border border-red-line bg-card p-3.5">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" className="mt-px flex-none text-red">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 7v6M12 16.5v.5" />
                </svg>
                <div>
                  <div className="font-semibold">{errorTitle(l.text)}</div>
                  <div className="mt-0.5 text-[13px] leading-normal text-ink-2">{l.text}</div>
                </div>
              </div>
            )
          if (l.role === 'partner') {
            const open = shown.has(i)
            // Hide keeps the translation; showing it again makes no second model call.
            const toggle = () => {
              setShown((s) => new Set(open ? [...s].filter((x) => x !== i) : [...s, i]))
              if (!open && !l.translation) void api.translate(i)
            }
            return (
              <div key={i} className="flex max-w-[84%] flex-col gap-1.5 self-start">
                {partner && <div className="pl-1 font-jp text-[12px] font-semibold text-accent">{partner}</div>}
                <div className="rounded-[6px_18px_18px_18px] border border-line bg-card px-4 pb-1.5 pt-2.5">
                  {jp}
                  {open && l.translation && <p className="m-0 mb-1 text-[14px] text-muted">{l.translation}</p>}
                  <button type="button" onClick={toggle} className="min-h-8 text-[13px] text-accent underline underline-offset-[3px]">
                    {open ? 'Hide translation' : 'Translate'}
                  </button>
                </div>
              </div>
            )
          }
          return (
          <div key={i} className="flex max-w-[84%] flex-col items-end gap-2 self-end">
            <div className="rounded-[18px_6px_18px_18px] bg-accent px-4 py-2.5 text-white [&_rt]:text-accent-rt">{jp}</div>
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
          )
        })}
        {busy && <p className="text-gray-400">…</p>}
        </div>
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
