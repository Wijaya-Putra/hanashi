import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { api, reason, type Save } from './api'
import { pill, Section } from './Section'

const DETAILS: Record<string, string> = { コハク: 'Kohaku · ACML 1.0', まお: 'Mao · ACML 1.0' } // from docs/voice-licenses.md
const RETRY_MS = 3000 // AivisSpeech can still be starting

export function VoiceSection({ value, save, play }: { value: string; save: Save; play: (wav: Uint8Array) => Promise<unknown> }) {
  const [voices, setVoices] = useState<string[]>() // undefined: not asked yet; empty: AivisSpeech is down
  const [playing, setPlaying] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    let left = false
    const load = async () => {
      const names = await api.voices().catch(() => [])
      if (left) return
      setVoices(names)
      if (!names.length) timer = setTimeout(load, RETRY_MS)
    }
    void load()
    return () => ((left = true), clearTimeout(timer))
  }, [])

  async function preview(name: string) {
    setPlaying(name)
    setError('')
    try {
      await play(await api.previewVoice(name))
    } catch (e) {
      setError(`The preview did not work (${reason(e)}).`)
    }
    setPlaying('')
  }

  const down = voices?.length === 0
  return (
    <Section title="Voice" help="AivisSpeech, on the processor. One voice per session.">
      <RadioGroup aria-label="Voice" className="grid-cols-2" value={value} onValueChange={(voice) => save({ voice })}>
        {(voices?.length ? voices : [value]).map((name) => (
          // The border grows inside the card, so the size stays the same.
          <div key={name} className="flex items-center rounded-xl border border-line-strong pr-3.5 has-data-[state=checked]:border-primary has-data-[state=checked]:inset-ring has-data-[state=checked]:inset-ring-primary">
            <Label className="min-w-0 flex-1 cursor-pointer gap-3 p-3.5 font-normal">
              <RadioGroupItem value={name} className="size-5 border-line-strong [&_svg]:size-2.5" />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span lang="ja" className="font-jp text-[16px] leading-normal font-bold">{name}</span>
                {DETAILS[name] && <span className="text-[12px] text-muted-foreground">{DETAILS[name]}</span>}
              </span>
            </Label>
            <Button variant="outline" aria-label={`Preview ${name}`} className={`${pill} min-h-9`} disabled={!voices?.length || !!playing} onClick={() => void preview(name)}>
              {playing === name ? 'Playing…' : 'Preview'}
            </Button>
          </div>
        ))}
      </RadioGroup>
      <div role="status" className="text-[13px] text-red-ink empty:hidden">
        {down
          ? 'AivisSpeech is not running. This is your saved voice.'
          : voices && !voices.includes(value)
            ? `Your saved voice ${value} is not installed in AivisSpeech. Choose another voice.`
            : error}
      </div>
      <p className="text-[12px] text-muted-foreground">Personal, non-commercial use. Voice credits are listed in docs/voice-licenses.md.</p>
    </Section>
  )
}
