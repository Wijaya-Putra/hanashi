type Vad = {
  listening: boolean
  start(): Promise<void>
  pause(): Promise<void>
  setOptions(o: { submitUserSpeechOnPause: boolean }): void
}

// Opens and closes the microphone of the voice detection, one step after the other: opening takes a moment,
// and a close in that moment would leave the microphone on.
// "want" is the session, or the push-to-talk key. Mute wins over it, and drops the speech that is being captured.
export function createMicSwitch(show: (open: boolean, error?: unknown) => void) {
  let vad: Vad | undefined // set when voice detection is loaded
  let wanted = false
  let muted = false
  let drop = false // muted: the speech so far must not be sent, also after a quick unmute
  let steps = Promise.resolve()
  const step = async () => {
    if (!vad) return
    try {
      if (vad.listening && (drop || !wanted)) {
        vad.setOptions({ submitUserSpeechOnPause: !drop }) // without a mute, releasing the push-to-talk key ends the turn
        await vad.pause()
      }
      drop = muted
      if (wanted && !muted && !vad.listening) await vad.start()
      show(vad.listening)
    } catch (e) {
      await vad.pause().catch(() => {}) // a failed start can count as listening
      show(false, e)
    }
  }
  const update = () => void (steps = steps.then(step))
  return {
    load(v: Vad) {
      vad = v
      update()
    },
    want(on: boolean) {
      wanted = on
      update()
    },
    mute(on: boolean) {
      muted = on
      if (on) drop = true
      update()
    },
    takesSpeech: () => !drop,
  }
}
