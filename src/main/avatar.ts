import { MOODS, type Mood } from './mood'

// The partner avatar. Images: one for each state, and optional ones for the mood while the partner speaks. Live2D: one motion for each state.
export const STATES = ['listening', 'thinking', 'speaking', 'muted', 'waking'] as const // "waking": Getting ready
export type PartnerState = (typeof STATES)[number]
export const IMAGE_MOODS = MOODS.filter((m) => m !== 'normal') // a normal line shows the Speaking image
export type AvatarSlot = PartnerState | (typeof IMAGE_MOODS)[number]
export type AvatarImages = Partial<Record<AvatarSlot, string>> // file names in the avatar folder
export type Motion = { group: string; no: number } // Live2D motions have no name, only a place in a group
export type AvatarMotions = Partial<Record<PartnerState, Motion>>
// avatarModel: "<folder>/<name>.model3.json" in the models folder; empty: no model yet
export type Avatar = { avatar: 'placeholder' | 'images' | 'live2d'; avatarImages: AvatarImages; avatarModel: string; avatarMotions: AvatarMotions }

export const isSlot = (v: unknown): v is AvatarSlot => ([...STATES, ...IMAGE_MOODS] as unknown[]).includes(v)
export const IMAGE_NAME = /^[\w-]+\.(png|webp|gif)$/
export const IMAGE_LIMIT_MB = 20
export const MODEL_NAME = /^[\w-]+\/[^/\\]+\.model3\.json$/i
export const isMotion = (v: unknown): v is Motion => {
  const m = v as Motion | undefined
  return typeof m?.group === 'string' && Number.isInteger(m.no) && m.no >= 0
}

// The files that fit, best first. No state (no session runs) shows the Listening image.
export function fittingImages(images: AvatarImages, state: PartnerState = 'listening', mood?: Mood) {
  const slots = [...(state === 'speaking' && isSlot(mood) ? [mood] : []), state, 'listening' as const]
  return slots.flatMap((slot) => images[slot] ?? [])
}

export type Model = {
  motions: (Motion & { file: string })[]
  expressions: string[]
  mouth: string[] // the parameters that open the mouth
  files: string[] // every file the model needs, relative to its folder
}

// Reads the content of a .model3.json file. Sounds and display names are left out: the app does not use them.
export function readModel(json: any): Model {
  const refs = json?.FileReferences
  const list = (v: unknown): any[] => (Array.isArray(v) ? v : [])
  const motions = Object.entries(refs?.Motions ?? {}).flatMap(([group, all]) => list(all).map((m, no) => ({ group, no, file: m?.File })))
  const expressions = list(refs?.Expressions)
  const files = [refs?.Moc, ...list(refs?.Textures), ...[refs?.Physics, refs?.Pose, refs?.UserData].filter(Boolean), ...expressions.map((e) => e?.File), ...motions.map((m) => m.file)]
  if (!list(refs?.Textures).length || !files.every((f) => f && typeof f === 'string')) throw new Error('This is not a Live2D model of Cubism 3 or newer.')
  const mouth = list(list(json.Groups).find((g) => g?.Name === 'LipSync')?.Ids).filter((id) => typeof id === 'string')
  return { motions, expressions: expressions.map((e) => String(e.Name)), mouth: mouth.length ? mouth : ['ParamMouthOpenY'], files: [...new Set(files)] }
}

export const motionFor = (motions: AvatarMotions, state: PartnerState = 'listening') => motions[state] ?? motions.listening

// The expression with the name of the mood. Some tools keep the file ending in the name.
export const expressionFor = (names: string[], mood?: Mood) => names.find((name) => name.toLowerCase().replace(/\.exp3(\.json)?$/, '') === mood)
