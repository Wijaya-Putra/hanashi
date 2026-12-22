import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { basename, join } from 'node:path'
import { CONFIRM_SESSIONS, Fact, PartnerFact } from './fact'
import { Mood, MOOD_PROMPT, MoodReader, removeLaterMarks, styleId } from './mood'
import { loadProfile, saveProfile } from './profile'

export type Card = { fixed: string; note: string; tag: string }
export type Ruby = { text: string; reading: string }[]
export type Line = { role: 'partner' | 'user' | 'error'; text: string; card?: Card; translation?: string; ruby?: Ruby; mood?: Mood } // a partner line without a mood is normal
// "ending": the goodbye and the save run. Only "on" takes lines from the learner.
export type SessionState = 'off' | 'on' | 'ending'
export type Message = { role: string; content: string } // one message to the model

class VoiceNotFound extends Error {}
// Ollama answered, but with an error (for example, the model failed to load).
class OllamaFailed extends Error {}
class ModelNotFound extends Error {}

type Voice = { url: string; name: string }
type Reaction = { text: string; audio: Uint8Array }

type Opts = {
  ollamaUrl: string
  model: string | (() => string) // a function is read at each session start
  voice?: Voice | (() => Voice) // a function is read at each session start, so a change never applies during a session
  whisperUrl?: string
  onChange?: (transcript: Line[]) => void // transcript changed: show it now
  onAudio?: (wav: Uint8Array, mood?: Mood) => void // one WAV per sentence, in order, with the mood of its reply; a reaction is a WAV of its own, right before the reply, without a mood
  onStopAudio?: () => void // End during a reply: stop the sound now and drop the audio that waits
  onSession?: (state: SessionState) => void
  onWriting?: (on: boolean) => void // a partner line starts or ends: also a check-in, a new topic and the goodbye
  now?: () => Date // the current time (default: the real clock)
  silenceMs?: number | (() => number) // a function is read at each session start: silence after the partner stops talking that brings a check-in, and then a new topic (default 20000)
  sessionDir?: string // one JSON file per session goes here; no folder means nothing is saved
  profileFile?: string // remembered facts about the user; no file means no memory
  mistakeBank?: string // JSON file of grammar tag -> count, filled from the cards
  personality?: () => string // who the partner is; read at each session start, so a change never applies during a session
  onPartnerName?: (name: string) => void // a session starts: the partner name for the window
  onFacts?: (facts: Fact[], added: Fact[]) => void // profile changed: all facts, plus the new ones for the notice
  onPartnerFacts?: (partnerFacts: PartnerFact[]) => void // the partner facts changed: all of them, no notice
}

const SYSTEM = [
  'あなたは相手の友だちです。先生でもインタビュアーでもありません。N5からN4の簡単な日本語で、一回に一文か二文だけ話してください。',
  'いつもタメ口で話してください。相手が「です・ます」で話しても、あなたは「です・ます」を使わないでください。',
  '「いいね」「まじで？」「そうなんだ」のように友だちらしく反応して、自分の気持ちや意見も言ってください。悲しい話には、やさしく反応してください。',
  '質問は、本当に知りたい時だけ、一つだけしてください。質問した次の返事では、質問しないで、感想や自分の話で終わってください。例:「ラーメン、いいね！私もみそラーメンが大好き。」',
  '相手の短い答えが二回続いたら（「はい」など）、答えの短さには何も言わないで、その話題をやめて、相手について覚えていることから新しい話題を始めてください。',
  '相手の生活や気分について話してください。日本語の勉強や上達については聞かないでください。',
  '会話を自分から終わらせないでください。絵文字とマークダウンは使わないでください。',
].join('')
// The greeting: the time of day and the gap since the last session, then one question. The question comes from the last session, else from a fact, else it is general.
// It offers only what exists: without a memory, the model invents one.
const greet = (now: Date, lastEnd: Date | undefined, summaries: boolean, facts: boolean) => {
  const hour = now.getHours()
  const hello = hour >= 5 && hour < 11 ? 'おはよう' : hour >= 11 && hour < 18 ? 'こんにちは' : 'こんばんは'
  return [
    `（今は${localDate(now)}の${hour}:${String(now.getMinutes()).padStart(2, '0')}です。会話を始めてください。まず「${hello}」と短くあいさつしてください。`,
    lastEnd ? gapText(daysBetween(lastEnd, now)) : '',
    '次に、質問を一つだけしてください。',
    summaries
      ? `前回の会話に予定や気になることがあれば、それについて聞いてください。${localDate(now)}より前の日付の予定は、もう終わっています。準備ではなく、結果を聞いてください。例:「試験どうだった？」まだ先の予定なら、今の気持ちや準備を聞いてください。なければ、`
      : '',
    facts ? '相手について覚えていることから聞いてください。それもなければ、' : '',
    'だれにでも答えやすい、やさしい質問をしてください。',
    summaries || facts ? '' : '相手のことはまだ何も知りません。前に聞いたように話さないでください。',
    '）',
  ].join('')
}
const GOODBYE = '（相手は今日の会話を終わります。短い別れのあいさつを一つだけ言ってください。質問はしないでください。）'
const CHECK_IN =
  '（相手はしばらく何も言っていません。友だちのように、まだいるか一言で確かめて、手伝うか、別の話にするか聞いてください。例:「まだいる？難しかった？別の話にする？」前の質問は、くり返さない、言い換えない。）'
const NEW_TOPIC =
  '（相手はまだ何も言っていません。前の話は終わりにして、新しい話題を一つだけ、短く始めてください。相手について覚えていることや、前に話したことから選んでください。何もなければ、身近でやさしい話題にしてください。）'
const SHORT_ANSWERS =
  '（相手の短い答えが二回続きました。短く反応してから、前の話題をやめて、すぐに新しい話題を一つ始めてください。相手について覚えていることや、前に話したことから選んでください。何もなければ、身近でやさしい話題にしてください。答えの短さには何も言わないでください。）'
// "はい。", "そうです。", "元気です。" A short question is not an answer.
const isShortAnswer = (text: string) => !/[？?]/.test(text) && text.replace(/[^\p{L}\p{N}]/gu, '').length <= 5
const PREVIEW = 'こんにちは。今日は何の話をする？' // the sample line of a voice preview
const REACTIONS = ['うん', 'うんうん', 'へえ'] // neutral, so they also fit sad news
const CORRECT =
  'You check one spoken Japanese sentence from an N5-N4 learner. Return JSON. "fixed": the corrected sentence, or the same sentence when it has no mistake. "note": one short English sentence about the fix. "tag": a short grammar tag in English (for example "particle は/が", "past tense"), or "OK" when there is no mistake. Casual forms (plain verbs, dropped particles, ね/よ, じゃない, ちゃう) are correct: never change them to polite forms. A missing 。 is not a mistake.'
const SUMMARIZE =
  'Summarize this Japanese conversation in a few short English sentences: the topics, the facts the learner told, and the learner\'s mood and plans, each with its date as YYYY-MM-DD (never "tomorrow" or "next week"). The first message can be the summary so far: keep its content.'
const DAY = 86_400_000 // ms
const SUMMARY_EVERY = 20 // user turns
const EXTRACT_EVERY = 10 // user turns
const EXTRACT =
  'List new facts about the learner from these lines the learner said in Japanese: name, home, work, family, hobbies, likes, plans. Return JSON. "facts": a list. Each fact has "text": one short English line, and "quote": the exact words of the learner. Skip facts in the known list. Return an empty list when there is no new fact.'
const TO_LEARN_LIMIT = 50 // lines of each speaker that wait for a later session; more would not fit in one model call
const PROFILE_LIMIT = 30 // facts; about 400 tokens in the prompt
const MERGE =
  'Merge these facts about a learner into one short English line. Return JSON. "text": the merged line. "quote": the most useful source quote of these facts.'
const EXTRACT_PARTNER =
  'These are lines that a conversation partner said in Japanese to a learner. List new facts that the partner told about itself: family, home, work, likes, habits, experiences, plans. Return JSON. "partnerFacts": a list. Each has "text": one short English line about the partner, and "quote": the exact words of the partner. Skip questions and everything the partner says about the learner. Skip facts in the known list. Return an empty list when there is no new fact.'
const PARTNER_PROFILE_LIMIT = 15 // partner facts
const MERGE_PARTNER =
  'Merge these facts that a conversation partner told about itself into one short English line. Return JSON. "text": the merged line. "quote": the most useful source quote of these facts.'
const FACT_FORMAT = {
  type: 'object',
  properties: { text: { type: 'string' }, quote: { type: 'string' } },
  required: ['text', 'quote'],
}
const FACTS_FORMAT = {
  type: 'object',
  properties: {
    facts: { type: 'array', items: FACT_FORMAT },
  },
  required: ['facts'],
}
const PARTNER_FACTS_FORMAT = {
  type: 'object',
  properties: {
    partnerFacts: { type: 'array', items: FACT_FORMAT },
  },
  required: ['partnerFacts'],
}
const CARD_FORMAT = {
  type: 'object',
  properties: { fixed: { type: 'string' }, note: { type: 'string' }, tag: { type: 'string' } },
  required: ['fixed', 'note', 'tag'],
}
const TRANSLATE = 'Translate this Japanese line into natural English. Return only the English translation.'
const FURIGANA =
  'Split this Japanese line into parts, in order, so that the parts joined give the exact line. "reading": the hiragana reading for a part with kanji, or "" for a part without kanji. Return JSON.'
const RUBY_FORMAT = {
  type: 'object',
  properties: {
    parts: {
      type: 'array',
      items: { type: 'object', properties: { text: { type: 'string' }, reading: { type: 'string' } }, required: ['text', 'reading'] },
    },
  },
  required: ['parts'],
}

// "2026-03-01" in local time
const localDate = (d: Date) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-')

// Calendar days in local time: 23:50 to 00:10 is 1 day. The rounding covers a clock change (summer time).
const daysBetween = (from: Date, to: Date) => Math.round((new Date(to).setHours(0, 0, 0, 0) - new Date(from).setHours(0, 0, 0, 0)) / DAY)

const gapText = (days: number) => {
  if (days < 0) return '' // the computer clock was moved back
  if (days === 0) return '相手と最後に話したのは今日です。「また来たね」と言ってください。その時に話したことは、「昨日」ではなく「さっき」や「今日」のことです。'
  return `相手と最後に話したのは${days}日前です。${days >= 3 ? '「久しぶり」と言ってください。' : ''}`
}

type ToLearn = { user: string[]; partner: string[] } // lines without a finished fact extraction
type SessionFile = { transcript?: Line[]; summary?: string; end?: string; toLearn?: ToLearn }

// The end of a saved session. Older files have no "end": the last save is the end, if it is within a day of the start.
// A later save time means that the file was copied, so the start (the file name) counts.
function sessionEnd(file: string, s: SessionFile) {
  if (s.end) return new Date(s.end)
  const start = new Date(basename(file, '.json').replace(/T(\d+)-(\d+)-(\d+)-(\d+)Z$/, 'T$1:$2:$3.$4Z'))
  const saved = statSync(file).mtime
  return Math.abs(saved.getTime() - start.getTime()) < DAY ? saved : start
}

// Headless turn engine. Text in, transcript out. Model service errors become transcript lines.
export class TurnEngine {
  transcript: Line[] = []
  session: SessionState = 'off'
  private ended = 0 // lines of the last session; a new session drops them, and keeps the errors after them
  private ending?: Promise<void> // End: the goodbye and the work after it
  private finishing?: Promise<void> // the end-session work that runs now
  private closing = false // the app closes: no new session
  private replyCall = new AbortController() // End aborts it: the reply in progress and the replies in line stop
  private pending: { line: Line; saveOld?: () => void }[] = [] // user lines that wait for a card; saveOld writes the file of an earlier session
  private cardCall?: AbortController
  private silence?: NodeJS.Timeout
  private afterSilence?: string // what the next silence brings; nothing while a reply runs and after the new topic
  private unheard?: { stop: AbortController; content: string } // a check-in or new topic on its way that the learner did not hear or see yet
  private shortAnswers = 0 // in a row, since the last new topic
  private learnerBusy = false // the learner speaks or has a draft: no silence timer
  private muted = false
  private voiceEnd = 0 // time when the last audio sent to the window stops playing
  private voice?: Voice
  private model: string
  private silenceMs = 20_000
  private reactions: Reaction[] = [] // made at launch, and again when the voice changes
  private lastReaction?: Reaction
  summary = '' // rolling summary of the lines before `summarized`
  private summarized = 0
  private file?: string
  private endedAt?: Date // End or app close; a later save of this session keeps it
  private lastEnd?: Date // the end of the session before this one
  facts: Fact[] = []
  partnerFacts: PartnerFact[] = [] // what the partner said about itself
  private extracted = 0 // user lines before this transcript index are extracted
  private partnerExtracted = 0 // the same for partner lines
  private toLearn: ToLearn = { user: [], partner: [] } // from the sessions before this one
  private extractDue = false
  private extractCall?: AbortController
  private summaryCall?: AbortController
  private personality = ''
  private pastSummaries: string[] = [] // the last 3 earlier sessions, oldest first
  private replying: Promise<void> = Promise.resolve() // the last reply in line: one reply at a time
  private idle = new AbortController() // a reply aborts it: summary, translation and furigana calls stop and run again after the reply
  private closed = new AbortController() // the close work is over: no more model calls or transcript lines
  constructor(private o: Opts) {
    this.voice = this.readVoice()
    this.model = this.readModel()
    this.personality = o.personality?.() ?? '' // the window shows the name before the first session
    if (o.profileFile) {
      try {
        const profile = loadProfile(o.profileFile)
        this.facts = profile.facts
        this.partnerFacts = profile.partnerFacts
      } catch (e) {
        // No memory this session, and the file stays as it is, so the user can fix it.
        this.transcript.push({ role: 'error', text: `The profile file ${o.profileFile} is broken (${(e as Error).message}). Fix or delete it and restart the app.` })
        this.o = { ...this.o, profileFile: undefined }
      }
    }
    if (o.mistakeBank) {
      try {
        this.mistakes()
      } catch (e) {
        // No mistake bank this session, and the file stays as it is, so the user can fix it.
        this.transcript.push({ role: 'error', text: `The mistake bank file ${o.mistakeBank} is broken (${(e as Error).message}). Fix or delete it and restart the app.` })
        this.o = { ...this.o, mistakeBank: undefined }
      }
    }
    if (o.sessionDir) mkdirSync(o.sessionDir, { recursive: true })
  }

  // Start button: a fresh transcript and session file, then the greeting.
  async start() {
    if (this.session !== 'off' || this.closing) return
    this.cardCall?.abort()
    this.cardCall = undefined
    if (this.file && this.pending.length) {
      const [file, content] = [this.file, this.sessionFile()]
      for (const p of this.pending) p.saveOld ??= () => this.write(file, content)
    }
    this.transcript = this.transcript.slice(this.ended)
    this.summary = ''
    this.summarized = this.extracted = this.partnerExtracted = 0
    this.toLearn = { user: [], partner: [] }
    this.replyCall = new AbortController()
    this.learnerBusy = false
    this.shortAnswers = 0
    this.endedAt = undefined
    if (this.o.sessionDir) {
      const dir = this.o.sessionDir
      // File names are ISO times, so name order is time order.
      const sessions = readdirSync(dir)
        .filter((f) => f.endsWith('.json'))
        .sort()
        .flatMap((f) => {
          try {
            const s = JSON.parse(readFileSync(join(dir, f), 'utf-8')) as SessionFile
            // Only a session where the partner spoke counts for the gap.
            return [{ summary: s.summary ?? '', toLearn: s.toLearn, end: s.transcript?.some((l) => l.role === 'partner') ? sessionEnd(join(dir, f), s) : undefined }]
          } catch {
            return [] // a broken session file does not stop the app
          }
        })
      this.pastSummaries = sessions.map((s) => s.summary).filter(Boolean).slice(-3)
      this.toLearn = sessions.at(-1)?.toLearn ?? this.toLearn // the last session has the lines of the ones before it too
      this.lastEnd = sessions.flatMap((s) => (s.end && !isNaN(s.end.getTime()) ? [s.end] : [])).at(-1)
      this.file = join(dir, `${this.now().toISOString().replace(/[:.]/g, '-')}.json`)
    }
    this.extractDue = this.toLearn.user.length + this.toLearn.partner.length > 0
    const oldVoice = this.voice?.name
    this.voice = this.readVoice()
    if (this.voice?.name !== oldVoice) void this.warmUp() // the reactions must have the new voice too
    const { silenceMs } = this.o
    this.silenceMs = (typeof silenceMs === 'function' ? silenceMs() : silenceMs) ?? 20_000
    const oldModel = this.model
    this.model = this.readModel()
    // The old model unloads first: the graphics memory has no room for two. The greeting waits in line for it.
    if (this.model !== oldModel) this.replying = this.replying.then(() => this.unload(oldModel))
    this.personality = this.o.personality?.() ?? ''
    this.o.onPartnerName?.(this.partnerName)
    if (this.ended) this.o.onChange?.([...this.transcript])
    this.ended = 0
    this.setSession('on')
    await this.priority({ role: 'user', content: greet(this.now(), this.lastEnd, this.pastSummaries.length > 0, this.facts.length > 0) })
  }

  // End button: the reply in progress stops, one goodbye, then the same work as app close.
  end(limitMs = 60_000) {
    if (this.session !== 'on') return this.ending ?? Promise.resolve()
    this.stopTalk()
    this.replyCall = new AbortController()
    return (this.ending = (async () => {
      await this.priority({ role: 'user', content: GOODBYE })
      if (!this.closing) await this.finish(limitMs)
      this.ending = undefined
      if (this.closing) return // close() does the work
      this.ended = this.transcript.length
      this.setSession('off')
      void this.correct() // the cards that the end-session work stopped
    })())
  }

  private now() {
    return this.o.now?.() ?? new Date()
  }

  private setSession(state: SessionState) {
    this.session = state
    this.o.onSession?.(state)
  }

  private stopTalk() {
    this.setSession('ending')
    this.endedAt = this.now()
    this.save()
    clearTimeout(this.silence)
    this.unheard = undefined
    this.replyCall.abort()
    this.voiceEnd = 0
    this.o.onStopAudio?.()
  }

  // From "Name: ハル", "名前：ハル" or "name is Haru" in the personality. No such text: "Partner".
  get partnerName() {
    return /(?:\bname[ \t]*(?:[:：]|is\b)|名前[ \t]*[:：は])[ \t\u3000]*([^\n,.;(、。（]+?)[ \t\u3000]*(?:です|だよ|[\n,.;(、。（]|$)/i.exec(this.personality)?.[1] ?? 'Partner'
  }

  // A spoken line brings a reaction before its reply; a typed line does not.
  async say(text: string, spoken = false) {
    if (this.session !== 'on') return
    this.learnerBusy = false // the draft or the speech is now a line
    clearTimeout(this.silence)
    const line: Line = { role: 'user', text }
    // A session counts for fact confirmation only when the user talks: at the first user line, every fact is one session older.
    if (!this.talked() && this.facts.length) this.setFacts(this.facts.map((f) => ({ ...f, sessions: f.sessions + 1 })))
    this.push(line)
    this.pending.push({ line })
    const turns = this.transcript.filter((l) => l.role === 'user').length
    if (turns % EXTRACT_EVERY === 0) this.extractDue = true
    this.shortAnswers = isShortAnswer(text) ? this.shortAnswers + 1 : 0
    const newTopic = this.shortAnswers === 2
    if (newTopic) this.shortAnswers = 0
    await this.priority(newTopic ? { role: 'user', content: SHORT_ANSWERS } : undefined, spoken)
    if (turns % SUMMARY_EVERY === 0 && this.session === 'on') void this.summarize()
  }

  // A reply goes first. Ollama runs one request at a time, so running idle calls stop and run again after the reply.
  // Replies wait in line, so a line said during the check-in gets its reply after the check-in.
  // The reaction waits in the same line, so it always comes right before its own reply. With no reply in line it plays at once.
  private async priority(extra?: Message, spoken = false, stop?: AbortSignal) {
    this.cardCall?.abort()
    this.cardCall = undefined
    this.extractCall?.abort()
    this.idle.abort()
    this.idle = new AbortController()
    const { signal } = this.replyCall
    const r = (this.replying = this.replying.then(async () => {
      if (signal.aborted || stop?.aborted) return
      const reaction = spoken ? this.react() : undefined
      this.o.onWriting?.(true)
      await this.reply(signal, extra, reaction, stop)
      this.o.onWriting?.(false)
    }))
    await r
    if (this.replying !== r) return // a newer reply in line starts the idle work after it
    if (this.session !== 'on') return // the end-session work goes first
    // Extraction runs in idle time: after the reply and after all waiting cards.
    void this.correct().then(() => {
      if (this.session === 'on' && this.extractDue && !this.pending.length) void this.extract()
    })
  }

  // App close: the same work as End, but no goodbye, because the window is gone.
  // Then the model unloads, also when Ollama runs as its own program that the app does not stop.
  async close(limitMs = 15_000) {
    if (this.session === 'on') this.stopTalk()
    const running = this.finishing // End already does the work
    this.closing = true
    if (!running) this.replyCall.abort() // a goodbye that nobody can hear
    await Promise.race([running ?? this.finish(limitMs), new Promise((r) => setTimeout(r, limitMs))])
    this.closed.abort() // a late call would load the model again
    await this.unload(this.model)
  }

  private async unload(model: string) {
    try {
      const body = JSON.stringify({ model, messages: [], keep_alive: 0 })
      await fetch(`${this.o.ollamaUrl}/api/chat`, { method: 'POST', signal: AbortSignal.timeout(2000), body })
    } catch {
      // Ollama is down or busy: the model unloads by itself after its keep-loaded time.
    }
  }

  // The end-session work: keep the facts and a summary of the lines since the last extraction and summary.
  // A running card call stops: this work goes first under the time limit.
  private finish(limitMs: number) {
    return (this.finishing = (async () => {
      this.cardCall?.abort()
      this.cardCall = undefined
      const work = async () => {
        await this.replying // a stopped reply still adds its last line
        const rest = this.file && this.transcript.slice(this.summarized).some((l) => l.role === 'user')
        await Promise.all([this.extract(), rest && this.summarize()])
      }
      let timer: NodeJS.Timeout | undefined
      await Promise.race([work(), new Promise((r) => (timer = setTimeout(r, limitMs)))])
      clearTimeout(timer)
      this.extractCall?.abort()
      this.summaryCall?.abort()
      this.finishing = undefined
    })())
  }

  // Facts and partner facts from the lines since the last run go into the profile file. The next say() stops it; it runs again later.
  private async extract() {
    if (!this.o.profileFile) return
    this.extractCall?.abort()
    const ctl = (this.extractCall = new AbortController())
    const upTo = this.transcript.length
    const failed = () => {} // a bad answer: the next run (turn 10 more, or close) tries these lines again
    await this.learnFacts(upTo, ctl.signal).catch(failed)
    if (!ctl.signal.aborted) await this.learnPartnerFacts(upTo, ctl.signal).catch(failed)
    if (!ctl.signal.aborted) this.extractDue = false
    this.save() // the lines that wait for an extraction changed
    if (this.extractCall === ctl) this.extractCall = undefined
  }

  private async learnFacts(upTo: number, signal: AbortSignal) {
    const lines = this.unlearned(upTo).user
    if (lines.length) {
      const known = this.facts.map((f) => f.text).join('\n')
      const messages = [{ role: 'system', content: `${EXTRACT}\nKnown:\n${known}` }, { role: 'user', content: lines.join('\n') }]
      const { facts } = JSON.parse(await this.chat(messages, FACTS_FORMAT, signal)) as { facts: Fact[] }
      const fresh: Fact[] = facts.filter((f) => f.text && f.quote).map((f) => ({ id: randomUUID(), text: f.text, quote: f.quote, sessions: 0 }))
      const next = await this.mergeOldest(() => this.facts, fresh, PROFILE_LIMIT, MERGE, signal, (m, old) => ({ ...m, sessions: Math.min(...old.map((f) => f.sessions)) }))
      this.setFacts(next, fresh.filter((f) => next.includes(f)))
    }
    this.extracted = upTo
    this.toLearn.user = []
  }

  // A separate call that sees only the partner lines, so the two lists never mix.
  private async learnPartnerFacts(upTo: number, signal: AbortSignal) {
    const lines = this.unlearned(upTo).partner
    if (lines.length) {
      const known = [this.personality, ...this.partnerFacts.map((f) => f.text)].join('\n')
      const messages = [{ role: 'system', content: `${EXTRACT_PARTNER}\nKnown:\n${known}` }, { role: 'user', content: lines.join('\n') }]
      const { partnerFacts } = JSON.parse(await this.chat(messages, PARTNER_FACTS_FORMAT, signal)) as { partnerFacts: PartnerFact[] }
      const fresh: PartnerFact[] = partnerFacts.filter((f) => f.text && f.quote).map((f) => ({ id: randomUUID(), text: f.text, quote: f.quote }))
      this.setPartnerFacts(await this.mergeOldest(() => this.partnerFacts, fresh, PARTNER_PROFILE_LIMIT, MERGE_PARTNER, signal, (m) => m))
    }
    if (this.talked()) this.partnerExtracted = upTo
    this.toLearn.partner = []
  }

  private talked() {
    return this.transcript.some((l) => l.role === 'user')
  }

  // The lines that the next extraction reads. The session file keeps them, so a later session, also after a restart, tries them again.
  private unlearned(upTo = this.transcript.length): ToLearn {
    const lines = (role: Line['role'], from: number) => this.transcript.slice(from, upTo).filter((l) => l.role === role).map((l) => l.text)
    return {
      user: [...this.toLearn.user, ...lines('user', this.extracted)],
      partner: [...this.toLearn.partner, ...(this.talked() ? lines('partner', this.partnerExtracted) : [])], // a launch without talk keeps nothing
    }
  }

  // The list with the fresh facts. Over the limit, the oldest facts become one. The profile changes only when the merge succeeds, so no fact is lost.
  private async mergeOldest<T extends PartnerFact>(current: () => T[], fresh: T[], limit: number, prompt: string, signal: AbortSignal, merged: (m: PartnerFact, old: T[]) => T) {
    const all = [...current(), ...fresh]
    if (all.length <= limit) return all
    const old = all.slice(0, all.length - limit + 1)
    const merge = [{ role: 'system', content: prompt }, { role: 'user', content: old.map((f) => `${f.text} (「${f.quote}」)`).join('\n') }]
    const m = JSON.parse(await this.chat(merge, FACT_FORMAT, signal)) as PartnerFact
    if (!m.text || !m.quote) throw new Error('incomplete merge')
    // An edit or delete during the merge call wins: an old fact that changed means a merge of stale text, so try again later.
    if (old.some((f) => !fresh.includes(f) && !current().includes(f))) throw new Error('facts changed during the merge')
    const keep = (f: T) => !old.includes(f)
    return [merged({ id: randomUUID(), text: m.text, quote: m.quote }, old), ...current().filter(keep), ...fresh.filter(keep)]
  }

  // Memory screen and notice: facts are found by their id, so a merge or delete in between cannot hit the wrong fact.
  editFact(id: string, to: string) {
    if (to.trim()) this.setFacts(this.facts.map((f) => (f.id === id ? { ...f, text: to.trim() } : f)))
  }

  deleteFact(id: string) {
    this.setFacts(this.facts.filter((f) => f.id !== id))
  }

  editPartnerFact(id: string, to: string) {
    if (to.trim()) this.setPartnerFacts(this.partnerFacts.map((f) => (f.id === id ? { ...f, text: to.trim() } : f)))
  }

  deletePartnerFact(id: string) {
    this.setPartnerFacts(this.partnerFacts.filter((f) => f.id !== id))
  }

  private setFacts(facts: Fact[], added: Fact[] = []) {
    this.facts = facts
    this.saveFacts()
    this.o.onFacts?.(facts, added)
  }

  private setPartnerFacts(partnerFacts: PartnerFact[]) {
    this.partnerFacts = partnerFacts
    this.saveFacts()
    this.o.onPartnerFacts?.(partnerFacts)
  }

  private saveFacts() {
    if (this.o.profileFile) saveProfile(this.o.profileFile, { facts: this.facts, partnerFacts: this.partnerFacts })
  }

  private async summarize() {
    this.summaryCall?.abort()
    const ctl = (this.summaryCall = new AbortController())
    const upTo = this.transcript.length
    try {
      const prev = this.summary ? [{ role: 'user', content: this.summary }] : []
      const summary = (await this.idleChat([{ role: 'system', content: `${SUMMARIZE} Today is ${localDate(this.now())} (${this.now().toLocaleDateString('en', { weekday: 'long' })}).` }, ...prev, ...this.history(false)], undefined, ctl.signal)).trim()
      if (upTo <= this.summarized) return // a summary of more lines came first
      this.summary = summary
      this.summarized = upTo
      this.save()
    } catch {
      // No new summary this time. The next one covers these lines too.
    }
  }

  // Text only, written after every change, so a crash loses nothing. During the session, "end" is the time of the last change.
  private save() {
    if (this.file) this.write(this.file, this.sessionFile())
  }

  private write(file: string, content: object) {
    writeFileSync(file, JSON.stringify(content, null, 2))
  }

  private sessionFile() {
    const { user, partner } = this.unlearned()
    const toLearn = this.o.profileFile && user.length + partner.length ? { user: user.slice(-TO_LEARN_LIMIT), partner: partner.slice(-TO_LEARN_LIMIT) } : undefined
    return { transcript: this.transcript, summary: this.summary, end: this.endedAt ?? this.now(), toLearn }
  }

  // Speech in: 16 kHz mono samples from voice detection. The WAV stays in memory; no audio file is written.
  async hear(samples: Float32Array) {
    if (this.session !== 'on' || this.muted) return
    const talk = this.replyCall // End replaces it
    const form = new FormData()
    form.append('file', new Blob([wav(samples)], { type: 'audio/wav' }), 'speech.wav')
    form.append('language', 'ja')
    form.append('response_format', 'json')
    form.append('temperature', '0.0')
    let text: string
    try {
      const r = await fetch(`${this.o.whisperUrl}/inference`, { method: 'POST', body: form })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      text = ((await r.json()) as { text: string }).text.trim()
    } catch (e) {
      this.note(`whisper.cpp is not reachable at ${this.o.whisperUrl} (${(e as Error).message}). Start whisper-server and try again.`)
      text = ''
    }
    if (talk !== this.replyCall) return // the session ended in between
    if (!text) return this.resumeSilence() // no words
    await this.say(text, true)
  }

  // Only a sound: it never becomes a transcript line. The window plays the reply audio after it.
  private react() {
    const others = this.reactions.filter((r) => r !== this.lastReaction) // never the same one twice in a row
    const next = others[Math.floor(Math.random() * others.length)]
    if (!next) return
    this.lastReaction = next
    this.play(next.audio)
    return next.text
  }

  // The learner started to speak or type: no check-in or new topic now, until a line comes or resumeSilence().
  cancelSilence() {
    this.learnerBusy = true
    this.stopSilence()
  }

  // No line came of it (noise, no words, a deleted draft): the whole silence counts again, at the same step.
  resumeSilence() {
    this.learnerBusy = false
    this.waitForSilence()
  }

  // Muted: no check-in and no new topic. Unmute counts the whole silence again. The learner can still type.
  mute(on: boolean) {
    this.muted = on
    if (on) this.stopSilence()
    this.resumeSilence() // the speech so far is dropped
  }

  // Stops the timer, and a check-in or new topic on its way. One that the learner already hears goes on.
  // It never stops a reply to the learner.
  private stopSilence() {
    clearTimeout(this.silence)
    if (!this.unheard) return
    this.unheard.stop.abort()
    this.afterSilence = this.unheard.content // the same step comes again after the next silence
    this.unheard = undefined
  }

  // Silence counts from the end of the partner voice.
  private waitForSilence() {
    clearTimeout(this.silence)
    const content = this.afterSilence
    if (!content || this.muted || this.learnerBusy || this.session !== 'on') return
    this.silence = setTimeout(() => {
      const stop = new AbortController()
      this.unheard = { stop, content }
      void this.priority({ role: 'user', content }, false, stop.signal)
    }, Math.max(0, this.voiceEnd - Date.now()) + this.silenceMs)
    this.silence.unref?.()
  }

  // Translate-on-tap: one extra model call. The translation stays on the line and is not part of the talk history.
  async translate(i: number) {
    const line = this.transcript[i]
    if (!line || line.translation) return
    try {
      line.translation = (await this.idleChat([{ role: 'system', content: TRANSLATE }, { role: 'user', content: line.text }])).trim()
      this.changed()
    } catch (e) {
      this.note(this.ollamaError(e))
    }
  }

  // Furigana from the model: no dictionary dependency. A wrong split shows the plain line, not garbled text.
  // shortcut: readings come from the model and can be wrong; use a dictionary (kuromoji) if users see bad readings.
  async furigana(i: number) {
    const line = this.transcript[i]
    if (!line || line.ruby || !/\p{Script=Han}/u.test(line.text)) return
    try {
      const { parts } = JSON.parse(await this.idleChat([{ role: 'system', content: FURIGANA }, { role: 'user', content: line.text }], RUBY_FORMAT)) as { parts: Ruby }
      if (parts.map((p) => p.text).join('') !== line.text) return
      line.ruby = parts
      this.changed()
    } catch {
      // No readings for this line; the line text still shows.
    }
  }

  note(text: string) {
    this.push({ role: 'error', text })
  }

  private push(l: Line) {
    if (this.closed.signal.aborted) return
    this.transcript.push(l)
    this.changed()
  }

  private changed() {
    this.o.onChange?.([...this.transcript])
    this.save()
  }

  // Draft cards for the waiting user lines, oldest first. The next say() can stop it.
  private async correct() {
    if (this.cardCall) return
    const ctl = (this.cardCall = new AbortController())
    while (this.pending.length && !ctl.signal.aborted) {
      const { line, saveOld } = this.pending[0]
      try {
        const messages = [{ role: 'system', content: CORRECT }, { role: 'user', content: line.text }]
        const card = JSON.parse(await this.chat(messages, CARD_FORMAT, ctl.signal)) as Card
        if (!card.fixed || !card.note || !card.tag) throw new Error('incomplete card')
        line.card = card
        if (saveOld) saveOld()
        else this.changed()
        if (card.tag !== 'OK') this.bank(card.tag)
      } catch {
        if (ctl.signal.aborted) return // the line stays in pending for the next run
        // Otherwise no card for this line. A down Ollama already shows as an error line from the reply.
      }
      this.pending.shift()
    }
    if (this.cardCall === ctl) this.cardCall = undefined
  }

  private mistakes(): Record<string, number> {
    const f = this.o.mistakeBank
    return f && existsSync(f) ? JSON.parse(readFileSync(f, 'utf-8')) : {}
  }

  private bank(tag: string) {
    if (!this.o.mistakeBank) return
    const m = this.mistakes()
    m[tag] = (m[tag] ?? 0) + 1
    writeFileSync(this.o.mistakeBank!, JSON.stringify(m, null, 2))
  }

  // The 3 most frequent error tags, so the partner can steer the talk toward them.
  private focus() {
    const top = Object.entries(this.mistakes()).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t]) => t)
    return top.length ? `この学習者がよく間違える文法: ${top.join('、')}。自然な会話の中で、これを使う機会を作ってください。` : ''
  }

  private async request(messages: Message[], stream: boolean, format?: object, signal?: AbortSignal) {
    const r = await fetch(`${this.o.ollamaUrl}/api/chat`, {
      method: 'POST',
      signal: AbortSignal.any([this.closed.signal, ...(signal ? [signal] : [])]),
      body: JSON.stringify({ model: this.model, stream, think: false, keep_alive: '1h', options: { num_ctx: 4096 }, format, messages }),
    })
    if (r.status === 404) throw new ModelNotFound()
    if (!r.ok) throw new OllamaFailed(`HTTP ${r.status}: ${((await r.json().catch(() => ({}))) as { error?: string }).error ?? 'no reason given'}`)
    return r
  }

  private async chat(messages: Message[], format?: object, signal?: AbortSignal) {
    const r = await this.request(messages, false, format, signal)
    return ((await r.json()) as { message: { content: string } }).message.content
  }

  // The answer in parts, as the model writes it. Ollama sends one JSON object per line; a network chunk can end anywhere, also inside a character.
  private async *chatStream(messages: Message[], signal: AbortSignal) {
    const r = await this.request(messages, true, undefined, signal)
    let done = false
    const read = (line: string) => {
      const part = JSON.parse(line) as { message?: { content: string }; error?: string; done?: boolean }
      done ||= !!part.done
      if (part.error) throw new OllamaFailed(part.error) // the HTTP status was already sent as OK
      return part.message?.content ?? ''
    }
    const utf8 = new TextDecoder()
    let buf = ''
    for await (const chunk of r.body!) {
      const lines = (buf + utf8.decode(chunk, { stream: true })).split('\n')
      buf = lines.pop()!
      for (const line of lines) if (line.trim()) yield read(line)
    }
    if (buf.trim()) yield read(buf)
    if (!done) throw new OllamaFailed('the reply stopped before its end')
  }

  private ollamaError(e: unknown) {
    if (e instanceof ModelNotFound) return `Ollama: the model "${this.model}" is not installed. Choose another model in Settings, then start a new session.`
    return e instanceof OllamaFailed
      ? `Ollama at ${this.o.ollamaUrl} gave an error (${e.message}). Close other programs that use the graphics card and try again.`
      : `Ollama is not reachable at ${this.o.ollamaUrl} (${(e as Error).message}). Start Ollama and try again.`
  }

  // An idle call: a reply stops it, and it runs again after the reply.
  private async idleChat(messages: Message[], format?: object, stop?: AbortSignal) {
    for (;;) {
      await this.replying
      const signal = this.idle.signal
      try {
        return await this.chat(messages, format, stop ? AbortSignal.any([signal, stop]) : signal)
      } catch (e) {
        if (!signal.aborted || stop?.aborted) throw e
      }
    }
  }

  // The rolling summary stands in for the lines it covers, so long talks fit the context.
  // The partner lines carry their mood marks again: the model copies the form of its earlier replies.
  private history(moods = true) {
    const summary = this.summary ? [{ role: 'system', content: `Conversation so far: ${this.summary}` }] : []
    return summary.concat(this.transcript
      .slice(this.summarized)
      .filter((l) => l.role !== 'error')
      .map((l) => ({ role: l.role === 'user' ? 'user' : 'assistant', content: moods && l.mood ? `[${l.mood}] ${l.text}` : l.text })))
  }

  // The partner prompt with what the partner remembers about the user.
  private system() {
    const facts = this.facts.map((f) => `- ${f.text}${f.sessions < CONFIRM_SESSIONS ? ' (unconfirmed: ask the user「〜だよね？」before you rely on it)' : ''}`)
    const past = this.pastSummaries.map((s) => `- ${s}`)
    return [
      SYSTEM + MOOD_PROMPT + this.focus(),
      ...(this.personality ? ['Who you are. Never contradict this:', this.personality] : []),
      ...(this.partnerFacts.length ? ['What you said about yourself in earlier talks. When a line conflicts with your personality, the personality wins:', ...this.partnerFacts.map((f) => `- ${f.text}`)] : []),
      ...(facts.length ? ['What you know about the user:', ...facts] : []),
      ...(past.length ? ['Earlier sessions, oldest first:', ...past] : []),
    ].join('\n')
  }

  // The history is read when the reply starts, so a reply that waited in line sees the replies before it.
  // end: End stops it, and the text so far stays. stop: a check-in or new topic that nobody heard yet leaves no line.
  private async reply(end: AbortSignal, extra?: Message, reaction?: string, stop?: AbortSignal) {
    const signal = stop ? AbortSignal.any([end, stop]) : end
    clearTimeout(this.silence) // a silence timer of an earlier reply must not fire during this one
    this.afterSilence = undefined
    let written = ''
    const mood = new MoodReader()
    const sentences = new SentenceSplitter()
    let failed: unknown
    let voiceQueue: Promise<number | undefined> = Promise.resolve(undefined) // sentences in line; carries the voice id
    const enqueue = (sentence: string) => {
      voiceQueue = voiceQueue.then((id) => this.speak(sentence, signal, mood.mood, id))
      voiceQueue.catch(() => {}) // handled below, after the partner line
    }
    try {
      const answer = withoutMood(this.chatStream([{ role: 'system', content: this.system() }, ...this.history(), ...(extra ? [extra] : [])], signal), mood)
      for await (const text of reaction ? withoutRepeat(answer, reaction) : answer) {
        written += text
        // One voice request per sentence, as soon as the sentence is complete.
        sentences.add(text).forEach(enqueue)
      }
      sentences.end().forEach(enqueue)
    } catch (e) {
      failed = e
    }
    if (stop?.aborted) return
    this.unheard = undefined // the line shows now
    // After a failure the text so far stays: its complete sentences are already on the way to the voice.
    const text = clean(written)
    if (text || !failed) this.push({ role: 'partner', text, ...(mood.mood && { mood: mood.mood }) })
    if (signal.aborted) return // End stopped it: no error, no voice
    if (failed) this.push({ role: 'error', text: this.ollamaError(failed) })
    try {
      await voiceQueue
    } catch (e) {
      if (signal.aborted) return
      this.push({
        role: 'error',
        text:
          e instanceof VoiceNotFound
            ? `AivisSpeech: ${e.message}. Choose another voice in Settings, then start a new session.`
            : `AivisSpeech voice failed at ${this.voice?.url} (${(e as Error).message}). Start AivisSpeech and try again.`,
      })
    }
    if (failed || this.session !== 'on') return
    // First a check-in, then one new topic; after it the partner waits for the user.
    if (extra?.content === NEW_TOPIC) return
    this.afterSilence = extra?.content === CHECK_IN ? NEW_TOPIC : CHECK_IN
    this.waitForSilence()
  }

  // Launch: make the reactions. This also loads the voice, because AivisSpeech loads it at the first synthesis.
  // A failure stays silent: the first spoken line shows the error if the voice is still down.
  async warmUp() {
    const v = this.voice
    if (!v) return
    const made: Reaction[] = (this.reactions = []) // a warm-up of the old voice that still runs fills only its own list
    try {
      const id = await this.voiceId(v)
      for (const text of REACTIONS) {
        // One failed reaction is left out; the others still play.
        await this.synthesize(v, id, text).then((audio) => made.push({ text, audio }), () => {})
      }
    } catch {
      // The talk works without reactions. The first line loads the voice instead.
    }
  }

  private readVoice() {
    return typeof this.o.voice === 'function' ? this.o.voice() : this.o.voice
  }

  private readModel() {
    return typeof this.o.model === 'function' ? this.o.model() : this.o.model
  }

  // Settings screen: the names of all models installed in Ollama.
  async models() {
    const r = await fetch(`${this.o.ollamaUrl}/api/tags`, { signal: AbortSignal.timeout(5000) })
    return ((await r.json()) as { models: { name: string }[] }).models.map((m) => m.name)
  }

  // Settings screen: the names of all voices installed in AivisSpeech.
  async voices() {
    return (await this.speakers(this.voice!, AbortSignal.timeout(5000))).map((s) => s.name)
  }

  // Settings screen: a sample line in any installed voice. The talk does not change.
  async previewVoice(name: string) {
    const v = { ...this.voice!, name }
    return this.synthesize(v, await this.voiceId(v), PREVIEW)
  }

  private async speakers(v: Voice, signal?: AbortSignal) {
    return (await (await fetch(`${v.url}/speakers`, { signal })).json()) as { name: string; styles: { name: string; id: number }[] }[]
  }

  private async voiceId(v: Voice, mood?: Mood, signal?: AbortSignal) {
    const speakers = await this.speakers(v, signal)
    const sp = speakers.find((s) => s.name === v.name)
    if (!sp) throw new VoiceNotFound(`voice "${v.name}" is not installed. Available: ${speakers.map((s) => s.name).join(', ')}`)
    return styleId(sp.styles, mood)
  }

  private async synthesize(v: Voice, id: number, text: string, signal?: AbortSignal) {
    const q = await fetch(`${v.url}/audio_query?speaker=${id}&text=${encodeURIComponent(text)}`, { method: 'POST', signal })
    if (!q.ok) throw new Error(`HTTP ${q.status}`)
    const w = await fetch(`${v.url}/synthesis?speaker=${id}`, { method: 'POST', signal, headers: { 'content-type': 'application/json' }, body: await q.text() })
    if (!w.ok) throw new Error(`HTTP ${w.status}`)
    return new Uint8Array(await w.arrayBuffer())
  }

  // Speaks one sentence. Returns the voice id for the next one.
  private async speak(sentence: string, signal: AbortSignal, mood?: Mood, id?: number) {
    const v = this.voice
    if (!v) return
    id ??= await this.voiceId(v, mood, signal)
    const audio = await this.synthesize(v, id, sentence, signal)
    signal.throwIfAborted() // End came in between: this sentence must not play
    this.play(audio, mood)
    return id
  }

  // The window plays each WAV after the one before it, so the end moves by the WAV length.
  private play(audio: Uint8Array, mood?: Mood) {
    const ms = audio.length > 44 ? ((audio.length - 44) / Buffer.from(audio).readUInt32LE(28)) * 1000 : 0
    this.unheard = undefined
    this.voiceEnd = Math.max(this.voiceEnd, Date.now()) + ms
    this.o.onAudio?.(audio, mood)
  }
}

// The reply text after its mood mark. The reader keeps the mood.
async function* withoutMood(parts: AsyncIterable<string>, mood: MoodReader) {
  try {
    for await (const part of parts) yield mood.add(part)
  } finally {
    yield mood.end() // the stream ended or failed early
  }
}

// The learner just heard the reaction, so the reply must not open with the same word again (へえ… へえ、).
// It holds the first characters back until they can no longer be that word. A reply that is only that word stays.
async function* withoutRepeat(parts: AsyncIterable<string>, reaction: string) {
  const word = reaction.startsWith('へ') ? 'へ[えぇー〜]+' : '(?:うん)+'
  const undecided = new RegExp(`^\\s*(?:${word})?[うへ]?[、。！？!?…\\s]*$`)
  const repeat = new RegExp(`^\\s*${word}[、。！？!?…\\s]+`)
  let start: string | undefined = ''
  try {
    for await (const part of parts) {
      if (start === undefined) {
        yield part
        continue
      }
      start += part
      if (undecided.test(start)) continue
      const text: string = start.replace(repeat, '')
      start = undefined
      yield text
    }
  } finally {
    if (start) yield start // the stream ended or failed early
  }
}

// Emoji, markdown and repeated mood marks would be read aloud. Every mark is inside one line, so a text can be cleaned line by line.
function clean(text: string) {
  return removeLaterMarks(text)
    .replace(/^[ \t]*(?:(?:>|(?:[-*+]|\d{1,2}[.)])[ \t\u3000])[ \t\u3000]*)+/gm, '') // "> ", "- ", "1. " at line start
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\uFE0F\u200D\u20E3*#`]/gu, '')
    .replace(/\[([^[\]\n]*)\]\([^)\n]*\)/g, '$1') // [text](url)
    .replace(/(?<![A-Za-z0-9_])(__?)([^\s_](?:[^_\n]*[^\s_])?)\1/g, '$2') // _x_ and __x__, but not a_b_c
    .replace(/~~([^\s~](?:[^~\n]*[^\s~])?)~~/g, '$1')
    .trim()
}

// A link, _x_ or ~~x~~ at the end of a cleaned text that the next characters can still close.
const OPEN_MARK = /\[[^[\]\n]*(?:\](?:\([^)\n]*)?)?$|(?<![A-Za-z0-9_])__?[^\s_][^_\n]*_?$|~~[^\s~][^~\n]*~?$/
const END_MARKS = '。？！?!'
const AFTER_END_MARK = new RegExp(`(?<=[${END_MARKS}])`)
const HAS_WORDS = new RegExp(`[^${END_MARKS}\\s]`)

// Cuts a reply that arrives in parts into clean sentences for the voice.
// It cleans the whole line each time, not one sentence: a mark can span sentences, and a list marker counts only at the line start.
class SentenceSplitter {
  private line = '' // the line that is not complete yet
  private taken = 0 // sentences of this line that were already returned

  // The sentences that this part completes.
  add(part: string) {
    const lines = (this.line + part).split('\n')
    this.line = lines.pop()!
    return [...lines.flatMap((line) => this.take(line, true)), ...this.take(this.line, false)]
  }

  // The rest, also without an end mark.
  end() {
    return this.take(this.line, true)
  }

  private take(line: string, complete: boolean) {
    let text = clean(line)
    if (!complete) text = text.replace(OPEN_MARK, '') // wait until the mark closes or the line ends
    const sentences = text.split(AFTER_END_MARK)
    if (!complete && !END_MARKS.includes(sentences.at(-1)!.slice(-1) || ' ')) sentences.pop()
    const fresh = sentences.slice(this.taken)
    this.taken = complete ? 0 : Math.max(this.taken, sentences.length) // a removed link can make an earlier "[" look open again
    return fresh.map((s) => s.trim()).filter((s) => HAS_WORDS.test(s))
  }
}

// 16-bit PCM WAV, 16 kHz mono: the format whisper.cpp reads without ffmpeg.
function wav(samples: Float32Array) {
  const b = Buffer.alloc(44 + samples.length * 2)
  b.write('RIFF', 0)
  b.writeUInt32LE(36 + samples.length * 2, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20) // PCM
  b.writeUInt16LE(1, 22) // mono
  b.writeUInt32LE(16000, 24)
  b.writeUInt32LE(32000, 28) // bytes per second
  b.writeUInt16LE(2, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(samples.length * 2, 40)
  samples.forEach((x, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x)) * 32767), 44 + i * 2))
  return b
}
