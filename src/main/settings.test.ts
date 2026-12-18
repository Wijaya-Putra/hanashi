import { expect, test } from 'vitest'
import { DEFAULTS, parseSettings } from './settings'

test('reads the voice, also with a byte-order mark', () => {
  expect(parseSettings('\uFEFF{"voice":"コハク"}').voice).toBe('コハク')
})

test.each(['', '{', '{"voice":""}', '{"voice":null}', '{"voice":3}', 'null'])('falls back to the default voice for %j', (text) => {
  expect(parseSettings(text).voice).toBe(DEFAULTS.voice)
})

test('reads the push-to-talk key; off when missing or bad', () => {
  expect(parseSettings('{"pushToTalk":"F2"}').pushToTalk).toBe('F2')
  for (const text of ['{}', '{"pushToTalk":3}', '{'] ) expect(parseSettings(text).pushToTalk).toBe('')
})
