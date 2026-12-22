import { Ear, MicOff } from 'lucide-react'

export type PartnerState = 'listening' | 'thinking' | 'speaking' | 'muted' | 'waking'

const STATES: Record<PartnerState, { label: string; name: string; color: string }> = {
  listening: { label: 'Listening', name: 'Listening', color: 'text-primary' },
  thinking: { label: 'Thinking…', name: 'Thinking', color: 'text-muted-foreground' },
  speaking: { label: 'Speaking', name: 'Speaking', color: 'text-red' },
  muted: { label: 'Mic muted', name: 'Muted', color: 'text-ink-2' },
  waking: { label: 'Getting ready…', name: 'Getting ready', color: 'text-muted-foreground' },
}

function Placeholder({ state }: { state?: PartnerState }) {
  const name = state && STATES[state].name
  return (
    <div
      role="img"
      aria-label={`Avatar placeholder${name ? `, ${name}` : ''}`}
      className="flex size-full flex-col items-center justify-center gap-2.5 rounded-[28px] border-2 border-dashed border-(--color-dashed) bg-nav-active text-center"
    >
      <svg width="64" height="64" viewBox="0 0 64 64" fill="none" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true" className="stroke-placeholder-icon">
        <circle cx="32" cy="24" r="11" />
        <path d="M12 56c2-11 10-17 20-17s18 6 20 17" />
      </svg>
      <div className="flex flex-col gap-0.5">
        <span className="text-[13px] font-semibold text-ink-2">Avatar placeholder</span>
        {name && <span className="text-[12px] text-muted-foreground">Live2D or “{name}” image</span>}
      </div>
    </div>
  )
}

// No state: no session runs. micOpen: the ring pulses only while the microphone hears the learner.
export function PartnerPanel({ state, name, voice, micOpen }: { state?: PartnerState; name: string; voice: string; micOpen: boolean }) {
  return (
    <section aria-label="Partner" className="flex w-[260px] flex-none flex-col items-center justify-center gap-2 overflow-y-auto border-r border-line bg-panel">
      <div className="flex w-full max-w-[280px] flex-col items-center gap-3 p-4">
        <div className="relative size-[200px]">
          {state === 'listening' && micOpen && <div className="partner-ring absolute -inset-1.5 rounded-[34px] border-2 border-primary" />}
          <Placeholder state={state} />
          {state === 'muted' && (
            <div className="absolute -right-1.5 -bottom-1.5 flex size-10 items-center justify-center rounded-full border-3 border-paper bg-ink text-white">
              <MicOff aria-hidden="true" className="size-[18px]" />
            </div>
          )}
        </div>
        <div className="max-w-full text-center font-jp text-[18px] font-bold break-words">{name}</div>
        <div className={`flex min-h-6 items-center gap-2 text-[13px] font-semibold ${state ? STATES[state].color : ''}`}>
          {state === 'listening' && <Ear aria-hidden="true" className="size-4" />}
          {state === 'thinking' && (
            <span aria-hidden="true" className="flex gap-1">
              {[0, 0.2, 0.4].map((s) => <span key={s} className="partner-dot size-1.5 rounded-full bg-current" style={{ animationDelay: `${s}s` }} />)}
            </span>
          )}
          {state === 'speaking' && (
            <span aria-hidden="true" className="flex h-[18px] items-center gap-[3px]">
              {[10, 16, 8, 14].map((h, i) => <span key={h} className="partner-bar w-[3px] rounded-[2px] bg-current" style={{ height: h, animationDelay: `${i * 0.15}s` }} />)}
            </span>
          )}
          {state && STATES[state].label}
        </div>
      </div>
      {voice && (
        <p className="px-6 text-center text-[12px] leading-normal text-muted-foreground">
          Voice: AivisSpeech · <span className="font-jp">{voice}</span>
        </p>
      )}
    </section>
  )
}
