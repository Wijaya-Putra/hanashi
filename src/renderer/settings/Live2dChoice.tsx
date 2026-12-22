import { useEffect, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { STATES as STATE_SLOTS, type AvatarMotions, type Motion, type PartnerState } from '../../main/avatar'
import { STATES } from '../PartnerPanel'
import { api, reason, type Save, type Settings } from './api'
import { pill } from './Section'

const key = (m: Motion) => `${m.no} ${m.group}`

type FileRowProps = { name: string; help: string; done?: boolean; children: ReactNode }
function FileRow({ name, help, done, children }: FileRowProps) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl bg-paper p-3.5">
      <div className="min-w-[200px] flex-1">
        <div className="font-semibold break-words">{name}</div>
        <div className="text-[13px] text-muted-foreground">{help}</div>
      </div>
      {done && <span className="text-[13px] font-semibold text-green">Imported</span>}
      {children}
    </div>
  )
}

// The Live2D part of the Partner avatar section. onModel: the main process has already saved these changes.
type Live2dChoiceProps = { model: string; motions: AvatarMotions; save: Save; onModel: (changes: Pick<Settings, 'avatarModel' | 'avatarMotions'>) => void }
export function Live2dChoice({ model, motions, save, onModel }: Live2dChoiceProps) {
  const [files, setFiles] = useState<Awaited<ReturnType<typeof api.live2d>>>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function run(work: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await work()
      setFiles(await api.live2d())
    } catch (e) {
      setError(reason(e))
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => void run(async () => {}), [])

  const choose = () =>
    run(async () => {
      const changes = await api.importModel()
      if (changes) onModel(changes)
    })
  const loaded = files?.model
  const modelHelp = loaded
    ? loaded.motions.length ? 'Pick a motion for each state below.' : 'This model lists no motions, so it only breathes and blinks.'
    : model && files ? 'Its files are missing. Choose the folder again.' : "Pick the folder with the model's .model3.json file."

  function setMotion(state: PartnerState, value: string) {
    const { [state]: _, ...rest } = motions
    const motion = loaded?.motions.find((m) => key(m) === value)
    save({ avatarMotions: motion ? { ...rest, [state]: { group: motion.group, no: motion.no } } : rest })
  }

  return (
    <>
      <FileRow name="Live2D Cubism Core" help={!files ? '' : files.core ? 'Hanashi uses your own copy.' : 'Not imported. Hanashi does not include it. Import live2dcubismcore.min.js once.'} done={files?.core}>
        <Button variant="outline" className={pill} disabled={busy} onClick={() => void run(api.importCore)}>
          {files?.core ? 'Replace file' : 'Import file'}
        </Button>
      </FileRow>
      <FileRow name={model ? model.split('/')[1].replace(/\.model3\.json$/i, '') : 'No model loaded'} help={modelHelp}>
        <Button variant="outline" className={pill} disabled={busy || !files?.core} onClick={() => void choose()}>
          Choose model folder
        </Button>
      </FileRow>
      <div role="status" className="text-[13px] text-red-ink empty:hidden">{error}</div>
      <div>
        <p className="pb-1.5 text-[13px] text-muted-foreground">Motion for each state</p>
        {STATE_SLOTS.map((state) => {
          const none = state === 'listening' ? 'No motion' : 'Same as Listening'
          const saved = loaded?.motions.find((m) => motions[state] && key(m) === key(motions[state]))
          return (
            <div key={state} className="flex items-center gap-3 border-t border-line-soft py-2.5">
              <div className="w-[130px] text-[13px] font-semibold">{STATES[state].name}</div>
              <Select value={saved ? key(saved) : 'none'} disabled={!loaded?.motions.length} onValueChange={(v) => setMotion(state, v)}>
                <SelectTrigger aria-label={`${STATES[state].name} motion`} className="min-h-10 min-w-0 flex-1 rounded-lg border-line-strong bg-card text-[13px] shadow-none">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  <SelectItem value="none">{loaded ? none : 'Load a model first'}</SelectItem>
                  {loaded?.motions.map((m) => (
                    <SelectItem key={key(m)} value={key(m)}>
                      {m.group || 'Motion'} {m.no + 1} · {m.file.split(/[\\/]/).pop()!.replace(/\.motion3\.json$/i, '')}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )
        })}
      </div>
      <p className="text-[12px] text-muted-foreground">
        {loaded && `Expressions: ${loaded.expressions.join(', ') || 'none'}. While the partner speaks, the one with the name of the mood shows (happy, calm, sad, teasing, sleepy). `}
        Only use a model whose license allows it. The mouth follows the voice when the model supports lip sync.
      </p>
    </>
  )
}
