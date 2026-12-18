import { useEffect, useRef, useState, type ReactNode } from 'react'
import { MicVAD } from '@ricky0123/vad-web'
import { createRoot } from 'react-dom/client'
import './style.css'
import type { Line } from '../main/engine'
import { CONFIRM_SESSIONS, type Fact } from '../main/fact'
import { leaveMemory, newFacts } from './newFacts'
import { changedPart } from './changedPart'
import { errorTitle } from './errorTitle'

const PROFILE_LIMIT = 30 // mirrors PROFILE_LIMIT in src/main/engine.ts

const draftLabel = (
  <span className="rounded border border-dashed border-(--color-dashed) px-1.5 py-px text-[11px] font-semibold tracking-[0.08em] text-muted-foreground">DRAFT</span>
)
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

const icon = (d: string) => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
)

// Edit opens a modal <dialog>: showModal() keeps focus inside and closes on Escape. (Electron has no window.prompt.)
function FactCard({ f, isNew }: { f: Fact; isNew: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [draft, setDraft] = useState('')
  const canSave = draft.trim() !== '' && draft.trim() !== f.text // an empty or unchanged text saves nothing
  const left = CONFIRM_SESSIONS - f.sessions
  const iconButton = 'flex size-10 items-center justify-center rounded-lg hover:bg-paper'
  const pill = 'inline-flex min-h-11 items-center justify-center rounded-[22px] text-sm'
  const close = () => dialog.current?.close()
  return (
    <article className="flex items-start gap-3.5 rounded-xl border border-line bg-card px-4 py-3.5">
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          {isNew && <span className="rounded-[10px] bg-red px-2 py-0.5 text-[11px] font-semibold tracking-[0.06em] text-white">NEW</span>}
          <span className="text-[15px] font-medium">{f.text}</span>
          {left > 0 && (
            <span className="rounded px-[7px] py-0.5 text-[11px] font-semibold text-red-ink bg-red-soft">
              Unconfirmed · {left} {left === 1 ? 'session' : 'sessions'} left
            </span>
          )}
        </div>
        <div lang="ja" className="font-jp text-[13px] text-muted-foreground">「{f.quote}」</div>
      </div>
      <div className="flex gap-0.5">
        <button type="button" aria-label="Edit fact" className={`${iconButton} text-ink-2`} onClick={() => {
            setDraft(f.text)
            dialog.current?.showModal()
          }}
        >
          {icon('M4 20h4L19 9l-4-4L4 16z')}
        </button>
        <button type="button" aria-label="Delete fact" className={`${iconButton} text-red-ink`} onClick={() => api.deleteFact(f.id)}>
          {icon('M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13')}
        </button>
      </div>
      <dialog
        ref={dialog}
        aria-labelledby={`edit-${f.id}`}
        className="m-auto w-full max-w-[520px] rounded-[18px] bg-card px-7 py-[26px] text-ink shadow-[0_20px_60px_rgba(28,27,25,0.25)] backdrop:bg-[rgba(28,27,25,0.45)]"
      >
        <form
          className="flex flex-col gap-[18px]"
          onSubmit={(e) => {
            e.preventDefault()
            if (!canSave) return // Enter in the text box submits too
            void api.editFact(f.id, draft)
            close()
          }}
        >
          <div className="flex items-start gap-3">
            <h2 id={`edit-${f.id}`} className="mr-auto text-xl font-semibold">Edit fact</h2>
            <button type="button" aria-label="Close" className="-mt-2 -mr-2.5 flex size-10 items-center justify-center text-muted-foreground" onClick={close}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor={`fact-${f.id}`} className="text-[13px] font-semibold">Fact</label>
            <input
              id={`fact-${f.id}`}
              className="min-h-[46px] rounded-[10px] border-2 border-primary px-3.5 text-[15px]"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
            <span className="text-xs text-muted-foreground">One short line in English. The partner reads this before every talk.</span>
          </div>
          <div className="flex flex-col gap-1.5 rounded-xl bg-paper px-3.5 py-3">
            <span className="text-xs text-muted-foreground">Where it came from</span>
            <span lang="ja" className="font-jp text-base">「{f.quote}」</span>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 border-t border-line-soft pt-1.5">
            <button
              type="button"
              className={`${pill} mr-auto px-3 text-red-ink`}
              onClick={() => {
                void api.deleteFact(f.id)
                close()
              }}
            >
              Delete fact
            </button>
            <button type="button" className={`${pill} border border-line-strong px-5`} onClick={close}>
              Cancel
            </button>
            <button type="submit" disabled={!canSave} className={`${pill} bg-ink px-5 font-semibold text-paper disabled:opacity-40`}>
              Save
            </button>
          </div>
        </form>
      </dialog>
    </article>
  )
}

// Buttons, not links: the app has no routing.
function Sidebar({ memory, go, newFactCount }: { memory: boolean; go: (memory: boolean) => void; newFactCount: number }) {
  const link = (active: boolean) =>
    `flex min-h-11 items-center gap-2.5 rounded-lg px-3 py-2.5 text-left hover:text-red ${active ? 'bg-nav-active font-semibold' : ''}`
  return (
    <aside className="flex w-[232px] flex-none flex-col gap-7 border-r border-line px-[22px] py-7">
      <div className="flex items-center gap-2.5 font-mincho text-[20px] font-semibold">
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
          {newFactCount > 0 && <span className="ml-auto rounded-[10px] bg-red px-2 py-px text-[12px] font-normal text-white">{newFactCount} new</span>}
        </button>
      </nav>
      <div className="mt-auto flex items-center gap-2 text-[12px] leading-normal text-muted-foreground">
        <span className="size-2 rounded-full bg-green" />
        All local · no audio saved
      </div>
    </aside>
  )
}

function Memory({ facts, newFactIds }: { facts: Fact[]; newFactIds: string[] }) {
  const [unconfirmedOnly, setUnconfirmedOnly] = useState(false)
  const unconfirmed = facts.filter((f) => f.sessions < CONFIRM_SESSIONS)
  const filter = (pressed: boolean) =>
    `min-h-9 rounded-[18px] border border-line-strong px-3.5 text-[13px] ${pressed ? 'bg-ink text-paper' : 'bg-card text-ink'}`
  return (
    <main className="flex min-w-0 flex-1 flex-col gap-6 overflow-y-auto px-8 pt-7 pb-10">
      <header className="flex flex-wrap items-end gap-x-6 gap-y-4">
        <div className="mr-auto flex flex-col gap-1">
          <h1 className="text-[26px] font-semibold">What Hanashi remembers</h1>
          <p className="text-muted-foreground">Every fact the partner uses about you. Edit or delete anything.</p>
        </div>
        <div className="flex min-w-[300px] flex-col gap-1.5">
          <div className="flex justify-between gap-3 text-[12px] text-muted-foreground">
            <span>Profile size</span>
            <span>{facts.length} of ~{PROFILE_LIMIT} facts</span>
          </div>
          <div className="h-1.5 rounded-[3px] bg-line">
            <div className="h-1.5 rounded-[3px] bg-primary" style={{ width: `${Math.min(100, (facts.length / PROFILE_LIMIT) * 100)}%` }} />
          </div>
        </div>
      </header>
      <section className="flex flex-col gap-3">
        <div className="flex items-center gap-1.5">
          <h2 className="mr-auto text-[15px] font-semibold">Profile facts</h2>
          <button type="button" aria-pressed={!unconfirmedOnly} className={filter(!unconfirmedOnly)} onClick={() => setUnconfirmedOnly(false)}>
            All
          </button>
          <button type="button" aria-pressed={unconfirmedOnly} className={filter(unconfirmedOnly)} onClick={() => setUnconfirmedOnly(true)}>
            Unconfirmed · {unconfirmed.length}
          </button>
        </div>
        {(unconfirmedOnly ? unconfirmed : facts).map((f) => (
          <FactCard key={f.id} f={f} isNew={newFactIds.includes(f.id)} />
        ))}
        {!facts.length && <p className="text-muted-foreground">No facts yet.</p>}
      </section>
    </main>
  )
}

function App() {
  const [facts, setFacts] = useState<Fact[]>([])
  const [newFactIds, setNewFactIds] = useState<string[]>([])
  const seenOnOpen = useRef<string[]>([]) // new-fact ids when Memory was opened
  const [memory, setMemory] = useState(false)
  const [lines, setLines] = useState<Line[]>([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(true)
  const [mic, setMic] = useState<ReactNode>()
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
      setNewFactIds((n) => newFacts(n, f, added))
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
        return setMic(<span className="text-red">Microphone is not available ({(e as Error).message}). Typing still works.</span>)
      }
      if (!pushToTalk) return setMic('Listening (headphones only)')
      setMic(
        <>
          Hold <kbd className="rounded border border-b-2 border-line-strong bg-card px-[5px] font-[inherit]">{pushToTalk}</kbd> to talk when the text box isn’t active (headphones only).
        </>,
      )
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
      <Sidebar memory={memory} go={go} newFactCount={memory ? 0 : newFactIds.length} />
      {screen}
    </div>
  )
  // Opening Memory clears the count; the NEW tags stay until the learner leaves Memory.
  function go(toMemory: boolean) {
    if (!memory && toMemory) seenOnOpen.current = newFactIds
    if (memory && !toMemory) setNewFactIds((n) => leaveMemory(n, seenOnOpen.current))
    setMemory(toMemory)
  }
  if (memory) return shell(<Memory facts={facts} newFactIds={newFactIds} />)

  return shell(
    <div className="flex min-w-0 flex-1 flex-col">
      <header className="flex items-center gap-5 border-b border-line px-8 py-5">
        <h1 className="mr-auto text-[18px] font-semibold">Talk</h1>
        <button
          type="button"
          aria-pressed={furigana}
          onClick={() => setFurigana(!furigana)}
          className="flex min-h-11 items-center gap-2.5 rounded-[22px] border border-line bg-card px-3.5"
        >
          <span className="font-jp text-[13px]">ふりがな</span>
          <span className={`relative h-5 w-9 rounded-[10px] ${furigana ? 'bg-primary' : 'bg-switch-off'}`}>
            <span className={`absolute top-0.5 size-4 rounded-full bg-card ${furigana ? 'left-[18px]' : 'left-0.5'}`} />
          </span>
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-8 pb-5 pt-7">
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
                {partner && <div className="pl-1 font-jp text-[12px] font-semibold text-primary">{partner}</div>}
                <div className="rounded-[6px_18px_18px_18px] border border-line bg-card px-4 pb-1.5 pt-2.5">
                  {jp}
                  {open && l.translation && <p className="m-0 mb-1 text-[14px] text-muted-foreground">{l.translation}</p>}
                  <button type="button" onClick={toggle} className="min-h-8 text-[13px] text-primary underline underline-offset-[3px]">
                    {open ? 'Hide translation' : 'Translate'}
                  </button>
                </div>
              </div>
            )
          }
          return (
          <div key={i} className="flex max-w-[84%] flex-col items-end gap-2 self-end">
            <div className="rounded-[18px_6px_18px_18px] bg-primary px-4 py-2.5 text-white [&_rt]:text-primary-rt">{jp}</div>
            {l.card &&
              (l.card.tag === 'OK' ? (
                <div className="flex items-center gap-2.5 rounded-xl border border-line bg-card px-3.5 py-2">
                  {draftLabel}
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-green"><path d="M5 12l5 5L20 7" /></svg>
                  <span className="text-[13px] text-ink-2">Natural sentence. No changes.</span>
                </div>
              ) : (
                <div className="flex min-w-[320px] flex-col gap-1.5 rounded-xl border border-line bg-card px-4 py-3">
                  <div className="flex items-center gap-2">
                    {draftLabel}
                    <span lang="ja" className="rounded bg-red-soft px-2 py-0.5 font-jp text-[12px] text-red-ink">{l.card.tag}</span>
                  </div>
                  {(() => {
                    const c = changedPart(l.text, l.card.fixed)
                    return (
                      <>
                        <div lang="ja" className="font-jp text-[16px] text-muted-foreground">{c.start}<s className="decoration-red">{c.wrong}</s>{c.end}</div>
                        <div lang="ja" className="font-jp text-[16px]">{c.start}{c.fixed && <span className="border-b-2 border-red font-bold text-red-ink">{c.fixed}</span>}{c.end}</div>
                      </>
                    )
                  })()}
                  <p className="m-0 text-[13px] leading-normal text-ink-2">{l.card.note}</p>
                </div>
              ))}
          </div>
          )
        })}
        {busy && <p className="text-muted-foreground">…</p>}
        </div>
      </div>
      <footer className="flex flex-col gap-3 border-t border-line bg-paper-2 px-8 pt-3.5 pb-[18px]">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] text-muted-foreground">
          {held && (
            <span className="flex items-center gap-1.5 font-semibold text-red">
              <span className="size-2 rounded-full bg-red motion-safe:animate-pulse" />
              Listening
            </span>
          )}
          <span className="mr-auto">{mic}</span>
        </div>
        <label htmlFor="msg" className="sr-only">
          Type a message
        </label>
        <div className="flex min-h-[52px] items-center gap-1.5 rounded-[26px] border border-line-strong bg-card py-1 pr-1 pl-5 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary">
          <input
            id="msg"
            lang="ja"
            className="min-w-0 flex-1 bg-transparent font-jp text-[17px] outline-none"
            value={text}
            onChange={(e) => (setText(e.target.value), void api.cancelSilence())} // a slow typist must not get an easier question
            onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && send()} // Enter that picks a kanji (IME) must not send
            placeholder="日本語で入力… (Enter to send)"
          />
          <button
            type="button"
            aria-label="Send"
            disabled={!text.trim()}
            onClick={send}
            className="flex size-11 flex-none items-center justify-center rounded-full bg-primary text-white disabled:bg-primary-muted"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </button>
        </div>
      </footer>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
