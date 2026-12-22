import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { DEFAULTS } from '../../main/settings'
import { api, reason, type Save } from './api'
import { Row } from './Row'
import { pill, Section } from './Section'
import { useRetry } from './useRetry'

const WHISPER = { running: 'Installed', stopped: 'Installed, not running', missing: 'Not found' }

export function ModelsSection({ value, save }: { value: string; save: Save }) {
  const models = useRetry(() => api.models().catch((): string[] => []), (names) => names.length > 0)
  const whisper = useRetry(() => api.whisperStatus(), (status) => status === 'running')
  const [error, setError] = useState('')
  const gone = !!models?.length && !models.includes(value)
  const problem =
    models?.length === 0
      ? 'Ollama is not running, or it has no models. This is your saved model.'
      : gone
        ? `Your saved model ${value} is not installed in Ollama. Choose another model.`
        : ''
  return (
    <Section title="Models and data" help="The programs and files that Hanashi uses on this laptop.">
      <div className="flex flex-col gap-3.5">
        <Row
          name="Conversation model"
          help={
            <>
              Runs in Ollama. Other models are not tested against the 3-second limit.
              <span role="status" className="block text-red-ink empty:hidden">{problem}</span>
            </>
          }
        >
          <Select value={value} onValueChange={(model) => save({ model })}>
            <SelectTrigger aria-label="Conversation model" className="h-10! min-w-[240px] rounded-lg border-line-strong bg-card shadow-none">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[...(gone || !models?.length ? [value] : []), ...(models ?? [])].map((name) => (
                <SelectItem key={name} value={name}>
                  {name}
                  {name === DEFAULTS.model && ' (default)'}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Row>
        <Row name="Speech to text" help="Whisper large-v3-turbo">
          {whisper && <span className={`text-[13px] font-semibold ${whisper === 'running' ? 'text-green' : 'text-red-ink'}`}>{WHISPER[whisper]}</span>}
        </Row>
        <Row
          name="Data folder"
          help={
            <>
              Session files, profile and mistake bank
              <span role="status" className="block text-red-ink empty:hidden">{error}</span>
            </>
          }
        >
          <Button variant="outline" className={pill} onClick={() => api.openDataFolder().then(() => setError(''), (e) => setError(`The folder did not open (${reason(e)}).`))}>
            Open data folder
          </Button>
        </Row>
      </div>
    </Section>
  )
}
