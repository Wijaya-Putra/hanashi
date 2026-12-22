import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { CHECK_IN_MAX, CHECK_IN_MIN } from '../../main/settings'
import { keyLabel } from '../keyLabel'
import type { Save, Settings } from './api'
import { Row } from './Row'
import { pill, Section } from './Section'

export function ConversationSection({ settings, save }: { settings: Settings; save: Save }) {
  return (
    <Section title="Conversation" help="How you and the partner take turns.">
      <div className="flex flex-col gap-3.5">
        <Row name="Show furigana when the app opens" help="You can still switch it on the Talk screen.">
          <Switch
            aria-label="Show furigana when the app opens"
            checked={settings.furiganaOnStart}
            onCheckedChange={(furiganaOnStart) => save({ furiganaOnStart })}
            className="h-7! w-12! px-[3px] data-[state=unchecked]:bg-switch-off [&_[data-slot=switch-thumb]]:size-5! [&_[data-slot=switch-thumb]]:bg-card"
          />
        </Row>
        <PushToTalk value={settings.pushToTalk} save={save} />
        <CheckInTime value={settings.checkInMs / 1000} save={save} />
        <Row name="Level" help="Fixed in version 1.">
          <span className="font-semibold">N5–N4</span>
        </Row>
      </div>
    </Section>
  )
}

function PushToTalk({ value, save }: { value: string; save: Save }) {
  const [waiting, setWaiting] = useState(false) // the next key becomes the push-to-talk key

  useEffect(() => {
    if (!waiting) return
    const take = (e: KeyboardEvent) => {
      if (e.code === 'Tab') return setWaiting(false) // Tab still moves the focus
      e.preventDefault() // Space must not press the button again
      e.stopPropagation() // the old key must not open the microphone
      if (e.code && e.code !== 'Escape') save({ pushToTalk: e.code })
      setWaiting(false)
    }
    addEventListener('keydown', take, true)
    return () => removeEventListener('keydown', take, true)
  }, [waiting])

  return (
    <Row name="Push-to-talk key" help={value ? "Works when the text box isn't active." : 'Off: your turn ends when you stop speaking.'}>
      {value ? (
        <kbd className="rounded-md border border-b-[3px] border-line-strong bg-card px-3 py-1 font-[inherit] font-semibold">{keyLabel(value)}</kbd>
      ) : (
        <span className="text-muted-foreground">Off</span>
      )}
      <Button variant="outline" className={pill} aria-label={waiting ? undefined : 'Change push-to-talk key'} onClick={() => setWaiting(true)} onBlur={() => setWaiting(false)}>
        {waiting ? 'Press a key… (Esc cancels)' : 'Change'}
      </Button>
      {value && (
        <Button variant="outline" className={pill} aria-label="Turn off push-to-talk" onClick={() => save({ pushToTalk: '' })}>
          Turn off
        </Button>
      )}
    </Row>
  )
}

const MIN = CHECK_IN_MIN / 1000
const MAX = CHECK_IN_MAX / 1000

// Saves only a time that the app accepts. Any other text stays in the box until the learner leaves it.
function CheckInTime({ value, save }: { value: number; save: Save }) {
  const [draft, setDraft] = useState(String(value))
  const good = (text: string) => text !== '' && Number(text) >= MIN && Number(text) <= MAX
  return (
    <Row
      name="Check-in time"
      help={good(draft) ? 'How long the partner waits before it checks on you.' : <span className="text-red-ink">Enter {MIN} to {MAX} seconds.</span>}
    >
      <Label className="font-normal">
        <Input
          type="number"
          aria-label="Check-in time in seconds"
          aria-invalid={!good(draft)}
          min={MIN}
          max={MAX}
          className="h-10 w-20 rounded-lg border-line-strong bg-card shadow-none"
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value)
            if (good(e.target.value)) save({ checkInMs: Math.round(Number(e.target.value) * 1000) })
          }}
          onBlur={() => setDraft(String(value))}
        />
        seconds
      </Label>
    </Row>
  )
}
