import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Upload, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { IMAGE_LIMIT_MB, IMAGE_MOODS, STATES as STATE_SLOTS, type Avatar, type AvatarImages, type AvatarSlot } from '../../main/avatar'
import { STATES } from '../PartnerPanel'
import { api, reason, type Save } from './api'
import { pill, Section } from './Section'

const stateTiles = STATE_SLOTS.map((slot) => ({ slot, name: STATES[slot].name }))
const moodTiles = IMAGE_MOODS.map((slot) => ({ slot, name: slot[0].toUpperCase() + slot.slice(1) }))
const choice = 'h-auto min-h-10 rounded-[18px]! px-4 text-[13px] font-normal hover:bg-transparent hover:text-ink data-[state=on]:bg-ink data-[state=on]:text-paper'

type TileProps = { name: string; file?: string; choose: (file: File) => void; remove: () => void }
function ImageTile({ name, file, choose, remove }: TileProps) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const take = (files: FileList | null) => files?.[0] && choose(files[0])
  return (
    <div
      role="group"
      aria-label={`${name} image`}
      className="flex min-w-0 flex-col gap-2"
      onDragOver={() => setOver(true)}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
      onDrop={(e) => (setOver(false), take(e.dataTransfer.files))}
    >
      <div className={`relative flex aspect-square flex-col items-center justify-center gap-1.5 overflow-hidden rounded-[14px] bg-nav-active p-2 text-center text-[12px] text-muted-foreground ${file ? 'border border-line' : 'border-2 border-dashed border-(--color-dashed)'} ${over ? 'ring-2 ring-primary' : ''}`}>
        {file ? (
          <>
            <img src={`avatar://images/${file}`} alt="" draggable={false} className="absolute inset-0 size-full object-cover" />
            <Button variant="outline" size="icon-sm" aria-label={`Remove ${name} image`} className="absolute top-1.5 right-1.5 rounded-full border-line-strong bg-card shadow-none" onClick={remove}>
              <X />
            </Button>
          </>
        ) : (
          <>
            <Upload aria-hidden="true" className="size-[26px]" strokeWidth={1.8} />
            Drop image
          </>
        )}
      </div>
      <div className="text-center text-[13px] font-semibold">{name}</div>
      <input
        ref={input}
        type="file"
        accept=".png,.webp,.gif"
        className="hidden"
        onChange={(e) => (take(e.target.files), (e.target.value = ''))} // the same file can be chosen again
      />
      <Button variant="outline" aria-label={`Choose ${name} image`} className={`${pill} min-h-9 px-2`} onClick={() => input.current?.click()}>
        Choose file
      </Button>
    </div>
  )
}

type AvatarSectionProps = { value: Avatar['avatar']; images: AvatarImages; live2d: ReactNode; save: Save; onImages: (images: AvatarImages) => void }
export function AvatarSection({ value, images, live2d, save, onImages }: AvatarSectionProps) {
  const [error, setError] = useState('')

  // A file dropped next to a tile must not open in the window: that would close the app screen and stop the talk.
  useEffect(() => {
    const stay = (e: DragEvent) => e.preventDefault()
    addEventListener('dragover', stay)
    addEventListener('drop', stay)
    return () => (removeEventListener('dragover', stay), removeEventListener('drop', stay))
  }, [])

  async function set(slot: AvatarSlot, file?: File) {
    setError('')
    try {
      if (file && file.size > IMAGE_LIMIT_MB * 1024 * 1024) throw new Error(`The image is larger than ${IMAGE_LIMIT_MB} MB.`)
      if (file) await createImageBitmap(file).then((b) => b.close(), () => Promise.reject(new Error('It is damaged, or it is not a PNG, WebP or GIF image.')))
      const next = await api.setAvatarImage(slot, file && new Uint8Array(await file.arrayBuffer()))
      onImages(next)
    } catch (e) {
      setError(file ? `Can't use ${file.name}. ${reason(e)}` : `Can't remove the image. ${reason(e)}`)
    }
  }

  const grid = (tiles: { slot: AvatarSlot; name: string }[]) => (
    <div className="grid grid-cols-5 gap-3">
      {tiles.map(({ slot, name }) => (
        <ImageTile key={slot} name={name} file={images[slot]} choose={(file) => void set(slot, file)} remove={() => void set(slot)} />
      ))}
    </div>
  )

  return (
    <Section
      title="Partner avatar"
      help="What shows on the Talk screen for each state."
      action={
        <ToggleGroup
          type="single"
          aria-label="Avatar type"
          className="gap-0.5 rounded-[22px] bg-line-soft p-[3px]"
          value={value}
          onValueChange={(v) => v && save({ avatar: v as Avatar['avatar'] })} // a click on the active button keeps it on
        >
          <ToggleGroupItem value="placeholder" className={choice}>Placeholder</ToggleGroupItem>
          <ToggleGroupItem value="images" className={choice}>Images per state</ToggleGroupItem>
          <ToggleGroupItem value="live2d" className={choice}>Live2D model</ToggleGroupItem>
        </ToggleGroup>
      }
    >
      {value === 'placeholder' ? (
        <div className="flex items-center gap-4 rounded-xl bg-paper p-3.5">
          <div className="size-[72px] flex-none rounded-[14px] border-2 border-dashed border-(--color-dashed) bg-nav-active" />
          <p className="text-[13px] leading-normal text-ink-2">A plain box with the state label. Good while you are testing speed and memory.</p>
        </div>
      ) : value === 'live2d' ? (
        live2d
      ) : (
        <>
          {grid(stateTiles)}
          <p className="text-[12px] text-muted-foreground">PNG, WebP or GIF. A state without an image uses the Listening one.</p>
          <h3 className="border-t border-line-soft pt-3.5 text-[14px] font-semibold">Speaking, by mood (optional)</h3>
          {grid(moodTiles)}
          <p className="text-[12px] text-muted-foreground">A mood without an image uses the Speaking one.</p>
          <div role="status" className="text-[13px] text-red-ink empty:hidden">{error}</div>
        </>
      )}
    </Section>
  )
}
