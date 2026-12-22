import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { DEFAULTS, PERSONALITY_LIMIT } from '../../main/settings'
import type { Save } from './api'
import { pill, Section } from './Section'

export function PersonalitySection({ value, save }: { value: string; save: Save }) {
  return (
    <Section title="Personality" help="Who your partner is: name, age, likes, daily life. The same for every voice.">
      <Textarea
        aria-label="Personality"
        aria-describedby="personality-count"
        rows={6}
        maxLength={PERSONALITY_LIMIT}
        className="rounded-[10px] border-line-strong px-3.5 py-2.5 font-jp text-[15px] leading-normal shadow-none md:text-[15px]"
        value={value}
        onChange={(e) => save({ personality: e.target.value })}
      />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[12px] text-muted-foreground">
        <span id="personality-count" className={value.length >= PERSONALITY_LIMIT ? 'text-red-ink' : ''}>
          {value.length} / {PERSONALITY_LIMIT}
        </span>
        <span className="mr-auto">{!value.trim() && 'An empty text uses the default.'}</span>
        <Button variant="outline" className={pill} disabled={value === DEFAULTS.personality} onClick={() => save({ personality: DEFAULTS.personality })}>
          Reset to default
        </Button>
      </div>
    </Section>
  )
}
