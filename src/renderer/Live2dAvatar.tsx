import { useEffect, useRef, useState, type ReactNode } from 'react'
import { motionFor, type AvatarMotions, type PartnerState } from '../main/avatar'
import type { Mood } from '../main/mood'
import type { Stage } from './live2dStage'

type CoreWindow = { Live2DCubismCore?: { MocVersion_53?: number } }

// Core must be there before the library loads.
async function loadCore() {
  const core = () => (window as CoreWindow).Live2DCubismCore
  if (!core())
    await new Promise<void>((done, fail) => {
      const script = document.createElement('script')
      script.src = 'avatar://core/live2dcubismcore.min.js'
      script.onload = () => done()
      script.onerror = () => (script.remove(), fail(new Error('Live2D Cubism Core is missing. Import it on the Settings screen.')))
      document.head.append(script)
    })
  if (core()?.MocVersion_53 === undefined) throw new Error('This Cubism Core does not work. Import the one from Cubism 5 SDK for Web R5, then restart Hanashi.')
}

// The library takes one model at a time: the next one waits until the last one is gone.
let last: Promise<unknown> = Promise.resolve()

async function open(model: string, onError: (e: unknown) => void) {
  if (!model) throw new Error('No Live2D model yet. Choose one on the Settings screen.')
  const gl = document.createElement('canvas').getContext('webgl2')
  if (!gl) throw new Error("This computer can't draw Live2D: WebGL 2 is not available.")
  gl.getExtension('WEBGL_lose_context')?.loseContext() // only a test
  await loadCore()
  const { openStage } = await import('./live2dStage') // Pixi and the Live2D library load only here
  return openStage(model, onError)
}

// fallback: shows while the model loads, and with a note when it can't show. The talk goes on without the model.
type Live2dAvatarProps = { model: string; motions: AvatarMotions; state?: PartnerState; mood?: Mood; label: string; fallback: (note?: string) => ReactNode }
export function Live2dAvatar({ model, motions, state, mood, label, fallback }: Live2dAvatarProps) {
  const box = useRef<HTMLDivElement>(null)
  const [stage, setStage] = useState<Stage>()
  const [error, setError] = useState('')

  useEffect(() => {
    let gone = false
    let mine: Stage | undefined
    const close = () => {
      mine?.close()
      mine = undefined
      setStage(undefined)
    }
    const fail = (e: unknown) => {
      if (gone) return
      console.error('Live2D avatar:', e)
      close()
      setError(e instanceof Error && e.message ? e.message : "The Live2D model can't show.")
    }
    setError('')
    last = last
      .then(async () => {
        if (gone) return
        mine = await open(model, fail)
        if (gone) return close()
        box.current?.replaceChildren(mine.canvas)
        setStage(mine)
      })
      .catch(fail)
    return () => {
      gone = true
      close()
    }
  }, [model])

  useEffect(() => stage?.show(motionFor(motions, state), state === 'speaking' ? mood : undefined), [stage, motions, state, mood])

  return (
    <>
      <div ref={box} role="img" aria-label={label} className={`absolute inset-0 overflow-hidden rounded-[28px] ${stage ? '' : 'hidden'}`} />
      {!stage && fallback(error)}
    </>
  )
}
