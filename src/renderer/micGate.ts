// The app has no echo cancellation: through speakers, the partner voice reaches the microphone and the partner answers itself.
// So the microphone hears silence while a sound plays or waits to play, and a short moment after it (the echo of the room).
export function createMicGate(tailMs = 300, onPlaying?: (playing: boolean) => void) {
  let sounds = 0
  let open = true
  let muted = false
  let track: { enabled: boolean } | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const set = (value: boolean) => {
    open = value
    if (track) track.enabled = open && !muted
  }
  return {
    // Push-to-talk opens a new track for each turn, also while a sound plays.
    attach(next: { enabled: boolean }) {
      track = next
      set(open)
    },
    // Mute wins over the sounds: it works at once, also on a track that opens later.
    mute(value: boolean) {
      muted = value
      set(open)
    },
    // A sound is in line. Call the result once, when it has ended.
    sound() {
      if (sounds++ === 0) onPlaying?.(true)
      clearTimeout(timer)
      set(false)
      return () => {
        if (--sounds > 0) return
        onPlaying?.(false)
        timer = setTimeout(() => set(true), tailMs)
      }
    },
  }
}
