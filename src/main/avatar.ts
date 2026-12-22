import { MOODS, type Mood } from './mood'

// The images of the partner avatar: one for each state, and optional ones for the mood while the partner speaks.
export const STATES = ['listening', 'thinking', 'speaking', 'muted', 'waking'] as const // "waking": Getting ready
export type PartnerState = (typeof STATES)[number]
export const IMAGE_MOODS = MOODS.filter((m) => m !== 'normal') // a normal line shows the Speaking image
export type AvatarSlot = PartnerState | (typeof IMAGE_MOODS)[number]
export type AvatarImages = Partial<Record<AvatarSlot, string>> // file names in the avatar folder
export type Avatar = { avatar: 'placeholder' | 'images'; avatarImages: AvatarImages }

export const isSlot = (v: unknown): v is AvatarSlot => ([...STATES, ...IMAGE_MOODS] as unknown[]).includes(v)
export const IMAGE_NAME = /^[\w-]+\.(png|webp|gif)$/
export const IMAGE_LIMIT_MB = 20

// The files that fit, best first. No state (no session runs) shows the Listening image.
export function fittingImages(images: AvatarImages, state: PartnerState = 'listening', mood?: Mood) {
  const slots = [...(state === 'speaking' && isSlot(mood) ? [mood] : []), state, 'listening' as const]
  return slots.flatMap((slot) => images[slot] ?? [])
}
