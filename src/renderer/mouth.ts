// How far the mouth of a Live2D avatar opens. The loudness comes from the bytes of the WAV, so the voice itself never goes through Web Audio.

const WINDOW = 0.03 // seconds of sound for one value

// The loudness (RMS, 0 to 1) at a time in seconds. A WAV that is not 16-bit PCM is silent.
export function loudness(wav: Uint8Array): (time: number) => number {
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
  const name = (at: number) => String.fromCharCode(...wav.subarray(at, at + 4))
  let channels = 0
  let rate = 0
  if (name(0) !== 'RIFF' || name(8) !== 'WAVE') return () => 0
  for (let at = 12; at + 8 <= wav.length; ) {
    const size = view.getUint32(at + 4, true)
    const start = at + 8
    if (name(at) === 'fmt ' && start + 16 <= wav.length) {
      if (view.getUint16(start + 14, true) !== 16) return () => 0
      channels = view.getUint16(start + 2, true)
      rate = view.getUint32(start + 4, true)
    }
    if (name(at) === 'data' && channels && rate) {
      const count = Math.floor(Math.min(size, wav.length - start) / 2)
      return (time) => {
        const from = Math.max(0, Math.floor(time * rate) * channels)
        const to = Math.min(count, from + Math.ceil(WINDOW * rate) * channels)
        let sum = 0
        for (let i = from; i < to; i++) sum += (view.getInt16(start + i * 2, true) / 32768) ** 2
        return to > from ? Math.sqrt(sum / (to - from)) : 0
      }
    }
    at = start + size + (size % 2)
  }
  return () => 0
}

type Playing = Pick<HTMLAudioElement, 'currentTime' | 'paused' | 'ended'>
let sound: { wav: Uint8Array; audio: Playing; at?: (time: number) => number } | undefined

// The sound that plays now. It only keeps the sound: the work starts when an avatar asks for the mouth.
export function voiceSound(wav: Uint8Array, audio: Playing) {
  sound = { wav, audio }
}

// 0 (closed) to 1 (open), or undefined when no sound plays.
export function mouthOpen() {
  if (!sound || sound.audio.paused || sound.audio.ended) return undefined
  sound.at ??= loudness(sound.wav)
  return Math.min(1, Math.max(0, (sound.at(sound.audio.currentTime) - 0.01) * 6))
}
