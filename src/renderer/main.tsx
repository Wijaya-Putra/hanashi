import { useEffect, useRef, useState, type ReactNode } from 'react'
import { MicVAD } from '@ricky0123/vad-web'
import { createRoot } from 'react-dom/client'
import './style.css'
import type { Line, SessionState } from '../main/engine'
import type { Avatar } from '../main/avatar'
import { CONFIRM_SESSIONS, type Fact, type PartnerFact } from '../main/fact'
import type { Mood } from '../main/mood'
import { createMicGate } from './micGate'
import { createMicSwitch } from './micSwitch'
import { PartnerPanel, type PartnerState } from './PartnerPanel'
import { leaveMemory, newFacts } from './newFacts'
import { keyLabel } from './keyLabel'
import { changedPart } from './changedPart'
import { errorTitle } from './errorTitle'
import { SettingsScreen } from './settings/SettingsScreen'
import { ArrowRight, Check, CircleAlert, Mic, MicOff, NotebookText, Pencil, Settings, Trash2 } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { Switch } from '@/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

const PROFILE_LIMIT = 30 // mirrors PROFILE_LIMIT in src/main/engine.ts

const draftLabel = (
  <Badge variant="outline" className="rounded border-dashed border-(--color-dashed) px-1.5 py-px text-[11px] font-semibold tracking-[0.08em] text-muted-foreground">DRAFT</Badge>
)
type TalkSettings = { voice: string; pushToTalk: string; endOfTurnMs: number; furiganaOnStart: boolean }
const api = (window as unknown as {
  hanashi: {
    start(): Promise<void>
    end(): Promise<void>
    session(): Promise<SessionState>
    onSession(cb: (state: SessionState) => void): void
    onStopAudio(cb: () => void): void
    onWriting(cb: (on: boolean) => void): void
    say(t: string): Promise<void>
    hear(samples: Float32Array): Promise<void>
    ready(): Promise<void>
    mute(on: boolean): Promise<void>
    cancelSilence(): Promise<void>
    resumeSilence(): Promise<void>
    translate(i: number): Promise<void>
    furigana(i: number): Promise<void>
    settings(): Promise<TalkSettings>
    partnerName(): Promise<string>
    onPartnerName(cb: (name: string) => void): void
    onTranscript(cb: (t: Line[]) => void): void
    onAudio(cb: (wav: Uint8Array, mood?: Mood) => void): void
    avatar(): Promise<Avatar>
    onAvatar(cb: (avatar: Avatar) => void): void
    facts(): Promise<Fact[]>
    editFact(id: string, to: string): Promise<void>
    deleteFact(id: string): Promise<void>
    onFacts(cb: (facts: Fact[], added: Fact[]) => void): void
    partnerFacts(): Promise<PartnerFact[]>
    editPartnerFact(id: string, to: string): Promise<void>
    deletePartnerFact(id: string): Promise<void>
    onPartnerFacts(cb: (partnerFacts: PartnerFact[]) => void): void
  }
}).hanashi

// Play sentences one after the other, in arrival order.
let queue: Promise<unknown> = Promise.resolve()
let stops = 0 // a sound from before the last stop does not play
let stopSound = () => {}
let showSpeaking = (_: boolean) => {} // the window sets these three
let showMood = (_?: Mood) => {}
let showMic = (_open: boolean, _error?: unknown) => {}
const micGate = createMicGate()
const micSwitch = createMicSwitch((open, error) => showMic(open, error))
// onPlay: this sound starts to play. The result resolves when it has ended or is dropped.
function enqueue(wav: Uint8Array, onPlay?: () => void) {
  const ended = micGate.sound()
  const mine = stops
  return (queue = queue.then(
    () =>
      new Promise<void>((done) => {
        if (mine !== stops) return done()
        const a = new Audio(URL.createObjectURL(new Blob([wav as BlobPart], { type: 'audio/wav' })))
        stopSound = () => (a.pause(), done())
        a.onended = a.onerror = () => done()
        onPlay?.()
        a.play().catch(() => done())
      }).then(ended),
  ))
}
// A sound of the talk shows as Speaking in the partner panel. A voice preview does not.
let partnerSounds = 0
// The mood belongs to the sound that plays, not to the newest line: sounds wait in line, and the line comes after its first sound.
function speak(wav: Uint8Array, mood?: Mood) {
  if (partnerSounds++ === 0) showSpeaking(true)
  void enqueue(wav, () => showMood(mood)).then(() => {
    if (--partnerSounds > 0) return
    showSpeaking(false)
    showMood(undefined)
  })
}
function stopAudio() {
  stops++
  stopSound()
}

// The same microphone settings as the vad-web defaults.
async function openMic() {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, autoGainControl: true, noiseSuppression: true },
  })
  micGate.attach(stream.getAudioTracks()[0])
  return stream
}

// A fact or a partner fact; only a fact can be new or unconfirmed.
// The shadcn/ui Dialog keeps focus inside and closes on Escape. (Electron has no window.prompt.)
type FactCardProps = {
  f: PartnerFact
  isNew?: boolean
  left?: number // sessions until the fact is confirmed
  edit: (id: string, to: string) => Promise<void>
  remove: (id: string) => Promise<void>
}
function FactCard({ f, isNew = false, left = 0, edit, remove }: FactCardProps) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const canSave = draft.trim() !== '' && draft.trim() !== f.text // an empty or unchanged text saves nothing
  const pill = 'min-h-11 rounded-[22px] px-5'
  return (
    <Card className="flex-row items-start gap-3.5 border-line px-4 py-3.5 shadow-none">
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          {isNew && <Badge variant="destructive" className="rounded-[10px] text-[11px] font-semibold tracking-[0.06em]">NEW</Badge>}
          <span className="text-[15px] font-medium">{f.text}</span>
          {left > 0 && (
            <Badge className="rounded bg-red-soft px-[7px] text-[11px] font-semibold text-red-ink">
              Unconfirmed · {left} {left === 1 ? 'session' : 'sessions'} left
            </Badge>
          )}
        </div>
        <div lang="ja" className="font-jp text-[13px] text-muted-foreground">「{f.quote}」</div>
      </div>
      <div className="flex gap-0.5">
        <Button variant="ghost" size="icon-lg" aria-label="Edit fact" className="text-ink-2" onClick={() => (setDraft(f.text), setEditing(true))}>
          <Pencil />
        </Button>
        <Button variant="ghost" size="icon-lg" aria-label="Delete fact" className="text-red-ink" onClick={() => remove(f.id)}>
          <Trash2 />
        </Button>
      </div>
      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent className="max-w-[520px] gap-[18px] rounded-[18px] border-0 bg-card px-7 py-[26px] sm:max-w-[520px]">
          <form
            className="flex flex-col gap-[18px]"
            onSubmit={(e) => {
              e.preventDefault()
              if (!canSave) return // Enter in the text box submits too
              void edit(f.id, draft)
              setEditing(false)
            }}
          >
            <DialogHeader>
              <DialogTitle className="text-xl">Edit fact</DialogTitle>
              <DialogDescription className="sr-only">Change the fact text. The source quote stays the same.</DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-2">
              <Label htmlFor={`fact-${f.id}`} className="text-[13px] font-semibold">Fact</Label>
              <Input id={`fact-${f.id}`} className="h-[46px] rounded-[10px] px-3.5 text-[15px] md:text-[15px]" value={draft} onChange={(e) => setDraft(e.target.value)} />
              <span className="text-xs text-muted-foreground">One short line in English. The partner reads this before every talk.</span>
            </div>
            <div className="flex flex-col gap-1.5 rounded-xl bg-paper px-3.5 py-3">
              <span className="text-xs text-muted-foreground">Where it came from</span>
              <span lang="ja" className="font-jp text-base">「{f.quote}」</span>
            </div>
            <DialogFooter className="items-center border-t border-line-soft pt-1.5 sm:justify-start">
              <Button type="button" variant="ghost" className={`${pill} mr-auto px-3 text-red-ink`} onClick={() => (void remove(f.id), setEditing(false))}>
                Delete fact
              </Button>
              <Button type="button" variant="outline" className={`${pill} border-line-strong bg-card shadow-none`} onClick={() => setEditing(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!canSave} className={`${pill} bg-ink font-semibold text-paper hover:bg-ink/90 disabled:opacity-40`}>
                Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  )
}

type Screen = 'talk' | 'memory' | 'settings'

// Buttons, not links: the app has no routing.
function Sidebar({ screen, go, newFactCount }: { screen: Screen; go: (screen: Screen) => void; newFactCount: number }) {
  const navItem = (active: boolean) =>
    `h-auto min-h-11 justify-start gap-2.5 rounded-lg px-3 py-2.5 text-[14px] hover:bg-transparent hover:text-red [&_svg:not([class*='size-'])]:size-[18px] ${active ? 'bg-nav-active font-semibold hover:bg-nav-active' : 'font-normal'}`
  return (
    <aside className="flex w-[232px] flex-none flex-col gap-7 border-r border-line px-[22px] py-7">
      <div className="flex items-center gap-2.5 font-mincho text-[20px] font-semibold">
        <div className="flex size-9 items-center justify-center rounded-lg bg-ink text-paper">話</div>
        <div className="tracking-[0.02em]">Hanashi</div>
      </div>
      <nav aria-label="Main" className="flex flex-col gap-1">
        <Button variant="ghost" className={navItem(screen === 'talk')} aria-current={screen === 'talk' ? 'page' : undefined} onClick={() => go('talk')}>
          <Mic />
          Talk
        </Button>
        <Button variant="ghost" className={navItem(screen === 'memory')} aria-current={screen === 'memory' ? 'page' : undefined} onClick={() => go('memory')}>
          <NotebookText />
          Memory
          {newFactCount > 0 && <Badge variant="destructive" className="ml-auto rounded-[10px] py-px text-[12px] font-normal">{newFactCount} new</Badge>}
        </Button>
        <Button variant="ghost" className={navItem(screen === 'settings')} aria-current={screen === 'settings' ? 'page' : undefined} onClick={() => go('settings')}>
          <Settings />
          Settings
        </Button>
      </nav>
      <div className="mt-auto flex items-center gap-2 text-[12px] leading-normal text-muted-foreground">
        <span className="size-2 rounded-full bg-green" />
        {screen === 'settings' ? 'Saved to settings.json' : 'All local · no audio saved'}
      </div>
    </aside>
  )
}

function Memory({ facts, partnerFacts, newFactIds }: { facts: Fact[]; partnerFacts: PartnerFact[]; newFactIds: string[] }) {
  const [unconfirmedOnly, setUnconfirmedOnly] = useState(false)
  const unconfirmed = facts.filter((f) => f.sessions < CONFIRM_SESSIONS)
  const filter = 'h-9 rounded-[18px]! border border-line-strong bg-card px-3.5 text-[13px] font-normal data-[state=on]:bg-ink data-[state=on]:text-paper'
  return (
    <main className="flex min-w-0 flex-1 flex-col gap-6 overflow-y-auto px-8 pt-7 pb-10">
      <header className="flex flex-wrap items-end gap-x-6 gap-y-4">
        <div className="mr-auto flex flex-col gap-1">
          <h1 className="text-[26px] font-semibold">What Hanashi remembers</h1>
          <p className="text-muted-foreground">Every fact the partner uses about you and about itself. Edit or delete anything.</p>
        </div>
        <div className="flex min-w-[300px] flex-col gap-1.5">
          <div className="flex justify-between gap-3 text-[12px] text-muted-foreground">
            <span>Profile size</span>
            <span>{facts.length} of ~{PROFILE_LIMIT} facts</span>
          </div>
          <Progress aria-label="Profile size" value={Math.min(100, (facts.length / PROFILE_LIMIT) * 100)} className="h-1.5 bg-line" />
        </div>
      </header>
      <section className="flex flex-col gap-3">
        <div className="flex items-center gap-1.5">
          <h2 className="mr-auto text-[15px] font-semibold">Profile facts</h2>
          <ToggleGroup
            type="single"
            aria-label="Filter facts"
            className="gap-1.5"
            value={unconfirmedOnly ? 'unconfirmed' : 'all'}
            onValueChange={(v) => v && setUnconfirmedOnly(v === 'unconfirmed')} // a click on the active button keeps it on
          >
            <ToggleGroupItem value="all" className={filter}>All</ToggleGroupItem>
            <ToggleGroupItem value="unconfirmed" className={filter}>Unconfirmed · {unconfirmed.length}</ToggleGroupItem>
          </ToggleGroup>
        </div>
        {(unconfirmedOnly ? unconfirmed : facts).map((f) => (
          <FactCard key={f.id} f={f} isNew={newFactIds.includes(f.id)} left={CONFIRM_SESSIONS - f.sessions} edit={api.editFact} remove={api.deleteFact} />
        ))}
        {!facts.length && <p className="text-muted-foreground">No facts yet.</p>}
      </section>
      <section className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-[15px] font-semibold">About the partner</h2>
          <p className="text-[13px] text-muted-foreground">What your partner said about itself. The personality wins when the two conflict.</p>
        </div>
        {partnerFacts.map((f) => (
          <FactCard key={f.id} f={f} edit={api.editPartnerFact} remove={api.deletePartnerFact} />
        ))}
        {!partnerFacts.length && <p className="text-muted-foreground">Nothing yet.</p>}
      </section>
    </main>
  )
}

function App() {
  const [facts, setFacts] = useState<Fact[]>([])
  const [partnerFacts, setPartnerFacts] = useState<PartnerFact[]>([])
  const [newFactIds, setNewFactIds] = useState<string[]>([])
  const seenOnOpen = useRef<string[]>([]) // new-fact ids when Memory was opened
  const [screen, setScreen] = useState<Screen>('talk')
  const [lines, setLines] = useState<Line[]>([])
  const [text, setText] = useState('')
  const draft = useRef(false) // the text box has text
  const [busy, setBusy] = useState(false)
  const [session, setSession] = useState<SessionState>('off')
  const [starting, setStarting] = useState(false) // Start is pressed, but the services are not ready yet
  const [mic, setMic] = useState<ReactNode>()
  const [micOpen, setMicOpen] = useState(false)
  const [micError, setMicError] = useState('')
  const [muted, setMuted] = useState(false)
  const [writing, setWriting] = useState(false) // the model writes a partner line
  const [speaking, setSpeaking] = useState(false) // a partner sound plays
  const [mood, setMood] = useState<Mood>() // of the partner sound that plays
  const [avatar, setAvatar] = useState<Avatar>()
  const [ready, setReady] = useState(false) // the services answer
  const [voice, setVoice] = useState('')
  const busyRef = useRef(false) // the voice callback needs the current value, not the first render's
  const [furigana, setFurigana] = useState(false)
  const asked = useRef(new Set<number>()) // lines already sent for readings
  const [shown, setShown] = useState(new Set<number>()) // partner lines with the translation open
  const [partner, setPartner] = useState('') // from the personality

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

  // No check-in while the text box has a draft (a slow typist); without one, the silence counts again.
  function holdSilence() {
    void (draft.current ? api.cancelSilence() : api.resumeSilence())
  }

  useEffect(() => {
    // The microphone is open only during a session.
    let state: SessionState = 'off'
    let pushToTalk: string | undefined // set when the settings are read; empty: the microphone is open all the time
    let vad: MicVAD | undefined
    let turnEnd = {} // the voice detection options that end a turn
    // At launch and at each session start, so a change never applies during a session.
    const apply = (s: TalkSettings) => {
      pushToTalk = s.pushToTalk
      setVoice(s.voice)
      setMic(
        pushToTalk ? (
          <>
            Hold <kbd className="rounded border border-b-2 border-line-strong bg-card px-[5px] font-[inherit]">{keyLabel(pushToTalk)}</kbd> to talk when the text box isn’t active, or type in Japanese (headphones only).
          </>
        ) : (
          'Speak, or type in Japanese (headphones only).'
        ),
      )
      // endOfTurnMs is the silence that ends a turn. With the key, only its release ends the turn. 400 is the vad-web default.
      turnEnd = pushToTalk ? { redemptionMs: 600_000, minSpeechMs: 0 } : { redemptionMs: s.endOfTurnMs, minSpeechMs: 400 }
      vad?.setOptions(turnEnd)
      micSwitch.want(state === 'on' && !pushToTalk)
    }
    const follow = (s: SessionState) => {
      state = s
      setSession(s)
      if (s === 'on') {
        setStarting(false)
        asked.current.clear() // line numbers start again
        setShown(new Set())
        void api.settings().then(apply)
      } else micSwitch.want(false)
    }
    showSpeaking = setSpeaking
    showMood = setMood
    showMic = (open, error) => {
      setMicOpen(open)
      if (open) setMicError('')
      if (error) setMicError((error as Error).message)
    }
    void api.mute(false) // a window that reloads starts with the microphone on
    void api.ready().then(() => setReady(true))
    api.onSession(follow)
    api.onStopAudio(stopAudio)
    api.onWriting(setWriting)
    api.onTranscript(setLines)
    api.onAudio(speak)
    api.session().then(follow)
    api.facts().then(setFacts)
    api.onPartnerFacts(setPartnerFacts)
    api.partnerFacts().then(setPartnerFacts)
    api.onAvatar(setAvatar)
    api.avatar().then(setAvatar)
    api.onPartnerName(setPartner)
    api.partnerName().then(setPartner)
    api.onFacts((f, added) => {
      setFacts(f)
      setNewFactIds((n) => newFacts(n, f, added))
    })
    // Headphones only: the partner voice must not reach the microphone.
    const isKey = (e: KeyboardEvent) => state === 'on' && !!pushToTalk && e.code === pushToTalk
    addEventListener('keydown', (e) => {
      if (!isKey(e) || (e.target as Element).matches('input, textarea')) return // in a text box the key only types
      e.preventDefault() // Space must not press a button too
      if (!e.repeat) micSwitch.want(true)
    })
    addEventListener('keyup', (e) => isKey(e) && micSwitch.want(false))
    api.settings().then(async (s) => {
      setFurigana(s.furiganaOnStart)
      apply(s)
      try {
        const loaded = await MicVAD.new({
          // Full URL: a relative path resolves against the bundled library module, not the page.
          baseAssetPath: new URL('vad/', location.href).href,
          onnxWASMBasePath: new URL('vad/', location.href).href,
          getStream: openMic,
          resumeStream: openMic,
          startOnLoad: false,
          onSpeechStart: () => void api.cancelSilence(), // a long answer must not get a check-in in the middle
          onVADMisfire: holdSilence, // only a noise
          onSpeechEnd: (samples) => {
            if (!micSwitch.takesSpeech() || busyRef.current) return holdSilence() // this speech is dropped
            void turn(() => api.hear(samples)).then(() => draft.current && holdSilence())
          },
        })
        vad = loaded
        vad.setOptions(turnEnd)
        micSwitch.load(vad)
      } catch (e) {
        showMic(false, e)
      }
    })
  }, [])

  async function start() {
    setStarting(true)
    busyRef.current = true
    setBusy(true)
    try {
      await api.start()
    } finally {
      busyRef.current = false
      setBusy(false)
      setStarting(false)
    }
  }

  function mute(on: boolean) {
    setMuted(on)
    micGate.mute(on)
    micSwitch.mute(on)
    void api.mute(on)
  }

  function send() {
    const t = text.trim()
    if (!t || busy) return
    setText('')
    draft.current = false
    turn(() => api.say(t))
  }

  const shell = (content: ReactNode) => (
    <div className="flex h-screen bg-paper font-sans text-[14px] text-ink">
      <Sidebar screen={screen} go={go} newFactCount={screen === 'memory' ? 0 : newFactIds.length} />
      {content}
    </div>
  )
  // Opening Memory clears the count; the NEW tags stay until the learner leaves Memory.
  function go(to: Screen) {
    if (screen !== 'memory' && to === 'memory') seenOnOpen.current = newFactIds
    if (screen === 'memory' && to !== 'memory') setNewFactIds((n) => leaveMemory(n, seenOnOpen.current))
    setScreen(to)
  }
  const partnerState: PartnerState | undefined = speaking
    ? 'speaking'
    : !ready || starting
      ? 'waking'
      : writing
        ? 'thinking'
        : session === 'on'
          ? busy ? 'thinking' : muted ? 'muted' : 'listening'
          : undefined
  if (screen === 'settings') return shell(<SettingsScreen play={(wav) => enqueue(wav)} />)
  if (screen === 'memory') return shell(<Memory facts={facts} partnerFacts={partnerFacts} newFactIds={newFactIds} />)

  return shell(
    <div className="flex min-w-0 flex-1 flex-col">
      <header className="flex items-center gap-5 border-b border-line px-8 py-5">
        <h1 className="mr-auto text-[18px] font-semibold">Talk</h1>
        <Label className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[22px] border border-line bg-card px-3.5 font-normal">
          <span className="font-jp text-[13px]">ふりがな</span>
          <Switch checked={furigana} onCheckedChange={setFurigana} className="h-5 w-9 data-[state=unchecked]:bg-switch-off [&_[data-slot=switch-thumb]]:bg-card" />
        </Label>
        {session !== 'off' && (
          <Button variant="outline" disabled={session === 'ending'} onClick={() => void api.end()} className="min-h-11 rounded-[22px] border-line-strong bg-card px-[18px] text-[14px] font-normal shadow-none">
            End session
          </Button>
        )}
      </header>
      <div className="flex min-h-0 flex-1">
      <PartnerPanel state={partnerState} mood={mood} avatar={avatar} name={partner} voice={voice} micOpen={micOpen} />
      <div className="min-w-0 flex-1 overflow-y-auto px-8 pb-5 pt-7">
        <div className="@container mx-auto flex max-w-[780px] flex-col gap-[18px]">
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
              <Alert key={i} className="w-auto max-w-[84%] self-start rounded-xl border-red-line p-3.5 has-[>svg]:gap-x-2.5 [&>svg]:size-5 [&>svg]:text-red">
                <CircleAlert />
                <AlertTitle className="font-semibold">{errorTitle(l.text)}</AlertTitle>
                <AlertDescription className="text-[13px] leading-normal text-ink-2">{l.text}</AlertDescription>
              </Alert>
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
                <Card className="gap-0 rounded-[6px_18px_18px_18px] border-line px-4 pb-1.5 pt-2.5 shadow-none">
                  {jp}
                  {open && l.translation && <p className="m-0 mb-1 text-[14px] text-muted-foreground">{l.translation}</p>}
                  <Button variant="link" onClick={toggle} className="h-8 self-start px-0 text-[13px] font-normal underline underline-offset-[3px]">
                    {open ? 'Hide translation' : 'Translate'}
                  </Button>
                </Card>
              </div>
            )
          }
          return (
          <div key={i} className="flex max-w-[84%] flex-col items-end gap-2 self-end">
            <div className="rounded-[18px_6px_18px_18px] bg-primary px-4 py-2.5 text-white [&_rt]:text-primary-rt">{jp}</div>
            {l.card &&
              (l.card.tag === 'OK' ? (
                <Card className="flex-row items-center gap-2.5 border-line px-3.5 py-2 shadow-none">
                  {draftLabel}
                  <Check aria-hidden="true" className="size-4 text-green" strokeWidth={2.2} />
                  <span className="text-[13px] text-ink-2">Natural sentence. No changes.</span>
                </Card>
              ) : (
                <Card className="min-w-[min(320px,84cqw)] gap-1.5 border-line px-4 py-3 shadow-none">
                  <div className="flex items-center gap-2">
                    {draftLabel}
                    <Badge lang="ja" className="rounded bg-red-soft font-jp text-[12px] font-normal text-red-ink">{l.card.tag}</Badge>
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
                </Card>
              ))}
          </div>
          )
        })}
        {busy && <p className="text-muted-foreground">…</p>}
        </div>
      </div>
      </div>
      {session !== 'on' ? (
      <footer className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line bg-paper-2 px-8 py-[18px]">
        <Button disabled={starting || session === 'ending'} onClick={() => void start()} className="min-h-13 gap-2.5 rounded-[26px] bg-ink px-7 text-[15px] font-semibold text-paper hover:bg-ink/90">
          Start session
          <ArrowRight />
        </Button>
        <span role="status" className="text-[13px] text-muted-foreground">
          {session === 'ending' ? 'Saving…' : starting ? 'Getting ready…' : 'The partner speaks first. The microphone is off until you start.'}
        </span>
      </footer>
      ) : (
      <footer className="flex flex-col gap-3 border-t border-line bg-paper-2 px-8 pt-3.5 pb-[18px]">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] text-muted-foreground">
          {micOpen && partnerState === 'listening' && (
            <span className="flex items-center gap-1.5 font-semibold text-red">
              <span className="size-2 rounded-full bg-red motion-safe:animate-pulse" />
              Listening
            </span>
          )}
          <span className="mr-auto">
            {micError ? <span className="text-red">Microphone is not available ({micError}). Typing still works.</span> : muted ? 'The microphone is off. Typing still works.' : mic}
          </span>
        </div>
        <Label htmlFor="msg" className="sr-only">
          Type a message
        </Label>
        <div className="flex items-center gap-3">
        <Button
          aria-label={micError ? 'Microphone is not available' : muted ? 'Microphone off. Click to unmute' : 'Microphone on. Click to mute'}
          disabled={!!micError}
          onClick={() => mute(!muted)}
          className={`size-13 flex-none rounded-full text-white [&_svg:not([class*='size-'])]:size-[22px] ${muted || micError ? 'bg-ink hover:bg-ink/90' : 'bg-red hover:bg-red/90'}`}
        >
          {muted || micError ? <MicOff strokeWidth={1.8} /> : <Mic strokeWidth={1.8} />}
        </Button>
        <div className="flex min-h-[52px] min-w-0 flex-1 items-center gap-1.5 rounded-[26px] border border-line-strong bg-card py-1 pr-1 pl-5 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary">
          <Input
            id="msg"
            lang="ja"
            className="h-auto min-w-0 flex-1 border-0 px-0 font-jp text-[17px] shadow-none focus-visible:ring-0 md:text-[17px]"
            value={text}
            onChange={(e) => (setText(e.target.value), (draft.current = !!e.target.value.trim()), holdSilence())}
            onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && send()} // Enter that picks a kanji (IME) must not send
            placeholder="日本語で入力… (Enter to send)"
          />
          <Button
            aria-label="Send"
            disabled={!text.trim()}
            onClick={send}
            className="size-11 rounded-full disabled:bg-primary-muted disabled:opacity-100 [&_svg:not([class*='size-'])]:size-[18px]"
          >
            <ArrowRight />
          </Button>
        </div>
        </div>
      </footer>
      )}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
