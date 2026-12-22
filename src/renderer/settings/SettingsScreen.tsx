import { useEffect, useState } from 'react'
import { CircleAlert } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { api, reason, type Settings } from './api'
import { AvatarSection } from './AvatarSection'
import { ConversationSection } from './ConversationSection'
import { Live2dChoice } from './Live2dChoice'
import { ModelsSection } from './ModelsSection'
import { PersonalitySection } from './PersonalitySection'
import { VoiceSection } from './VoiceSection'

// Every change goes to settings.json at once, also each typed character. So nothing is lost when the learner leaves the screen or closes the app.
export function SettingsScreen({ play }: { play: (wav: Uint8Array) => Promise<unknown> }) {
  const [settings, setSettings] = useState<Settings>()
  const [error, setError] = useState('')

  useEffect(() => {
    api.settings().then(setSettings, (e) => setError(reason(e)))
  }, [])

  function save(changes: Partial<Settings>) {
    setSettings((s) => s && { ...s, ...changes })
    api.saveSettings(changes).then(() => setError(''), (e) => setError(reason(e)))
  }

  return (
    <main className="min-w-0 flex-1 overflow-y-auto px-8 pt-7 pb-12">
      <div className="flex max-w-[860px] flex-col gap-5">
        <header className="flex flex-col gap-1">
          <h1 className="text-[26px] font-semibold">Settings</h1>
          <p className="text-muted-foreground">Saved on this laptop. Changes apply from the next session.</p>
        </header>
        {error && (
          <Alert className="sticky top-0 z-10 rounded-xl border-red-line p-3.5 [&>svg]:text-red">
            <CircleAlert />
            <AlertTitle className="font-semibold">Can't read or save settings.json</AlertTitle>
            <AlertDescription className="text-[13px] text-ink-2">{error}</AlertDescription>
          </Alert>
        )}
        {settings && (
          <>
            <PersonalitySection value={settings.personality} save={save} />
            <AvatarSection
              value={settings.avatar}
              images={settings.avatarImages}
              live2d={<Live2dChoice model={settings.avatarModel} motions={settings.avatarMotions} save={save} onModel={(changes) => setSettings((s) => s && { ...s, ...changes })} />}
              save={save}
              onImages={(avatarImages) => setSettings((s) => s && { ...s, avatarImages })}
            />
            <VoiceSection value={settings.voice} save={save} play={play} />
            <ConversationSection settings={settings} save={save} />
            <ModelsSection value={settings.model} save={save} />
          </>
        )}
      </div>
    </main>
  )
}
