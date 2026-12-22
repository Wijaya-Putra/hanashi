import { expect, test } from 'vitest'
import { createMicSwitch } from './micSwitch'

const settle = () => new Promise((r) => setTimeout(r, 20))

// Like MicVAD: opening takes a moment, and a pause sends the speech so far, unless that is off.
function setup() {
  const sent: string[] = []
  const shown: boolean[] = []
  let submit = true
  let speech = ''
  const mic = createMicSwitch((open) => shown.push(open))
  const send = () => {
    if (speech && mic.takesSpeech()) sent.push(speech)
    speech = ''
  }
  const vad = {
    listening: false,
    opened: 0,
    async start() {
      await new Promise((r) => setTimeout(r, 5))
      this.listening = true
      this.opened++
    },
    async pause() {
      await Promise.resolve()
      this.listening = false
      if (submit) send()
      speech = ''
    },
    setOptions: (o: { submitUserSpeechOnPause: boolean }) => void (submit = o.submitUserSpeechOnPause),
  }
  return { mic, vad, sent, shown, speak: (s: string) => (speech = s), endOfTurn: send }
}

test('speech that is being captured when the learner mutes is not sent', async () => {
  const { mic, vad, sent, speak } = setup()
  mic.load(vad)
  mic.want(true)
  await settle()
  speak('secret')
  mic.mute(true)
  await settle()
  expect(vad.listening).toBe(false)
  expect(sent).toEqual([])
})

test('a quick mute and unmute drops the captured speech too, and the microphone opens again', async () => {
  const { mic, vad, sent, speak, endOfTurn } = setup()
  mic.load(vad)
  mic.want(true)
  await settle()
  speak('secret')
  mic.mute(true)
  mic.mute(false)
  endOfTurn() // voice detection ends the turn before the microphone closes
  await settle()
  expect(sent).toEqual([])
  expect(vad.listening).toBe(true)
  speak('hello')
  endOfTurn()
  expect(sent).toEqual(['hello'])
})

test('push-to-talk: release sends the speech, mute with the key down does not', async () => {
  const { mic, vad, sent, speak } = setup()
  mic.load(vad)
  mic.want(true)
  await settle()
  speak('hello')
  mic.want(false)
  await settle()
  expect(sent).toEqual(['hello'])
  mic.want(true)
  await settle()
  speak('secret')
  mic.mute(true)
  mic.want(false)
  await settle()
  expect(sent).toEqual(['hello'])
})

test('the push-to-talk key does not open a muted microphone', async () => {
  const { mic, vad } = setup()
  mic.load(vad)
  mic.mute(true)
  mic.want(true)
  await settle()
  expect(vad.opened).toBe(0)
})

test('mute while the microphone opens closes it again', async () => {
  const { mic, vad, shown } = setup()
  mic.want(true)
  mic.load(vad)
  await new Promise((r) => setTimeout(r, 1))
  mic.mute(true)
  await settle()
  expect(vad.listening).toBe(false)
  expect(shown.at(-1)).toBe(false)
})

test('a microphone that does not open shows its error and stays closed', async () => {
  const errors: unknown[] = []
  const mic = createMicSwitch((open, error) => error && errors.push([open, (error as Error).message]))
  mic.want(true)
  await settle()
  mic.load({ listening: false, start: () => Promise.reject(new Error('no device')), pause: async () => {}, setOptions: () => {} })
  await settle()
  expect(errors).toEqual([[false, 'no device']])
})
