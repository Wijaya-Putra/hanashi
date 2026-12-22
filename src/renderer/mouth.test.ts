import { expect, test } from 'vitest'
import { loudness, mouthOpen, voiceSound } from './mouth'

// A 16-bit WAV of 0.5 s at 24000 Hz: silence, then from 0.2 s a wave with this amplitude.
function wav({ amplitude = 0.3, channels = 1, bits = 16, extra = false, size = undefined as number | undefined } = {}) {
  const rate = 24000
  const samples = new Int16Array(rate * 0.5 * channels)
  for (let i = rate * 0.2 * channels; i < samples.length; i++) samples[i] = Math.sin(Math.floor(i / channels) / 10) * amplitude * 32767
  const head = Buffer.alloc(36)
  head.write('RIFF\0\0\0\0WAVEfmt ', 'latin1')
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(channels, 22)
  head.writeUInt32LE(rate, 24)
  head.writeUInt32LE(rate * channels * 2, 28)
  head.writeUInt16LE(channels * 2, 32)
  head.writeUInt16LE(bits, 34)
  const list = extra ? Buffer.from('LIST\x03\0\0\0abc\0', 'latin1') : Buffer.alloc(0) // an odd size has one byte more
  const data = Buffer.from('data\0\0\0\0')
  data.writeUInt32LE(size ?? samples.byteLength, 4)
  return new Uint8Array(Buffer.concat([head, list, data, Buffer.from(samples.buffer)]))
}

test.each([['mono', {}], ['stereo', { channels: 2 }], ['a WAV with another part before the sound', { extra: true }], ['a WAV with an unknown length', { size: 0xffffffff }]])('reads the loudness over time: %s', (_, options) => {
  const at = loudness(wav(options))
  expect(at(0.1)).toBe(0)
  expect(at(0.4)).toBeCloseTo(0.3 / Math.SQRT2, 1)
  expect(at(0.6)).toBe(0) // after the end
})

test.each([['an empty file', new Uint8Array()], ['another file', new Uint8Array(100).fill(65)], ['24-bit sound', wav({ bits: 24 })], ['a cut file', wav().slice(0, 30)]])('%s has no loudness and gives no error', (_, bytes) => {
  expect(loudness(bytes)(0.4)).toBe(0)
})

test('the mouth follows the sound that plays: closed in silence, wider when louder, never past 1', () => {
  const open = (amplitude: number, currentTime: number) => (voiceSound(wav({ amplitude }), { currentTime, paused: false, ended: false }), mouthOpen())
  expect(open(0.1, 0.1)).toBe(0)
  expect(open(0.05, 0.4)).toBeGreaterThan(0.1)
  expect(open(0.1, 0.4)).toBeGreaterThan(open(0.05, 0.4)!)
  expect(open(1, 0.4)).toBe(1)
})

test('no sound plays: the mouth is free for the motion', () => {
  voiceSound(wav(), { currentTime: 0.4, paused: true, ended: false })
  expect(mouthOpen()).toBeUndefined()
  voiceSound(wav(), { currentTime: 0.5, paused: false, ended: true })
  expect(mouthOpen()).toBeUndefined()
})
