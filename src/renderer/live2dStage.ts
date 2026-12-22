import { Application } from 'pixi.js'
import { Config, CubismSetting, Live2DSprite, LogLevel, Priority } from 'easy-live2d'
import { expressionFor, readModel, type Motion } from '../main/avatar'
import type { Mood } from '../main/mood'
import { mouthOpen } from './mouth'

// Draws one Live2D model. Only Live2dAvatar.tsx loads this file, after Cubism Core.

const SIZE = 400 // pixels: 2 for each pixel of the 200 px box. The processor draws, so the size and the frame rate cost a lot.
const FPS = 30

// The library has no "clear expression", so an empty one is the default: it fades the last one out.
const DEFAULT = { Name: 'hanashi-default', File: 'hanashi-default.exp3.json' }
const DEFAULT_URL = `data:application/json,${encodeURIComponent('{"Type":"Live2D Expression","FadeInTime":0.5,"FadeOutTime":0.5,"Parameters":[]}')}`

Config.MouseFollow = false
Config.MotionSound = false // else the sounds of the model play over the voice
Config.MotionGroupIdle = 'hanashi-none' // else the library starts motions by itself; a real group can have the name ""
Config.DebugLogEnable = false
Config.CubismLoggingLevel = LogLevel.LogLevel_Warning

export type Stage = {
  canvas: HTMLCanvasElement
  show(motion?: Motion, mood?: Mood): void // the motion repeats until the next one
  close(): void
}

// onError: the model stopped after it was open.
export async function openStage(file: string, onError: (e: unknown) => void): Promise<Stage> {
  const url = (path: string) => `avatar://models/${path.split(/[\\/]/).map(encodeURIComponent).join('/')}`
  const answer = await fetch(url(file))
  if (!answer.ok) throw new Error('The files of the Live2D model are missing. Choose its folder again on the Settings screen.')
  const json = await answer.json()
  const model = readModel(json)
  const refs = json.FileReferences
  refs.Expressions = [...(Array.isArray(refs.Expressions) ? refs.Expressions : []), DEFAULT]
  const folder = file.split('/')[0]

  const app = new Application()
  let sprite: Live2DSprite | undefined
  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    sprite?.destroy()
    app.destroy({ removeView: true })
  }
  await app.init({ width: SIZE, height: SIZE, resolution: 1, backgroundAlpha: 0, preference: 'webgl' })
  try {
    app.ticker.maxFPS = FPS
    app.canvas.className = 'size-full'
    app.canvas.addEventListener('webglcontextlost', () => closed || onError(new Error('The graphics part of the window stopped. Open the Talk screen again to load the Live2D model.')))

    const modelSetting = new CubismSetting({ modelJSON: json })
    modelSetting.redirectPath(({ file }) => (file === DEFAULT.File ? DEFAULT_URL : url(`${folder}/${file}`)))
    sprite = new Live2DSprite({ modelSetting })
    app.stage.addChild(sprite)
    await sprite.ready
    sprite.onLive2D('error', onError)
    // The model fills the width, from the top: a tall model shows the head and the chest.
    // The library fits the height of the model into the sprite, so the sprite is a square.
    const { width, height } = sprite.getModelCanvasSize()!
    const side = SIZE * Math.max(1, height / width)
    sprite.setSize(side, side)
    sprite.position.set((SIZE - side) / 2, 0)
  } catch (e) {
    close()
    throw new Error(`The Live2D model can't load. ${(e as Error).message}`, { cause: e })
  }

  let mouth = 0
  sprite.onBeforePhysics((parameters, seconds) => {
    const target = mouthOpen()
    if (target === undefined && mouth < 0.01) return // the motion can move the mouth
    const goal = target ?? 0
    mouth += (goal - mouth) * Math.min(1, seconds * (goal > mouth ? 25 : 12)) // opens faster than it closes
    for (const id of model.mouth) parameters.setParameterValueById(id, mouth)
  })

  let motion: Motion | undefined
  let expression = DEFAULT.Name
  function play(next: Motion) {
    const again = () => setTimeout(() => !closed && motion === next && play(next)) // after the frame that ended it
    void sprite!.startMotion({ group: next.group, no: next.no, priority: Priority.Force, onFinished: again }).catch(onError)
  }
  return {
    canvas: app.canvas,
    show(next, mood) {
      const known = model.motions.find((m) => m.group === next?.group && m.no === next.no)
      if (known !== motion) {
        motion = known
        if (known) play(known)
      }
      const name = expressionFor(model.expressions, mood) ?? DEFAULT.Name
      if (name !== expression) sprite!.setExpression({ expressionId: (expression = name) })
    },
    close,
  }
}
