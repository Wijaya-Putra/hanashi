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

test('waits 800 ms after speech when the file has no end-of-turn time', () => {
  expect(parseSettings('{}').endOfTurnMs).toBe(800)
})

test.each([400, 1400, 5000])('reads an end-of-turn time of %d ms', (ms) => {
  expect(parseSettings(`{"endOfTurnMs":${ms}}`).endOfTurnMs).toBe(ms)
})

test.each(['"1400"', 'null', 'true', '[1400]', '-1', '0', '399', '5001', '1e999'])('falls back to 800 ms for an end-of-turn time of %s', (value) => {
  expect(parseSettings(`{"endOfTurnMs":${value}}`).endOfTurnMs).toBe(800)
})

test('a bad end-of-turn time keeps the other settings', () => {
  expect(parseSettings('{"voice":"まお","pushToTalk":"F2","endOfTurnMs":"long"}')).toEqual({ voice: 'まお', pushToTalk: 'F2', endOfTurnMs: 800, personality: DEFAULTS.personality })
})

test('reads the personality', () => {
  expect(parseSettings('{"personality":"Name: ユキ\\nLikes: cats"}').personality).toBe('Name: ユキ\nLikes: cats')
})

test('cuts the personality at 500 characters', () => {
  expect(parseSettings(JSON.stringify({ personality: 'あ'.repeat(500) + 'い' })).personality).toBe('あ'.repeat(500))
})

test.each(['{}', '{"personality":""}', '{"personality":" \\n "}', '{"personality":3}', '{'])('uses the default personality for %j', (text) => {
  const { personality } = parseSettings(text)
  expect(personality).toMatch(/Japan/)
  expect(personality).toMatch(/food/)
  expect(personality).toMatch(/games/)
  expect(personality.length).toBeLessThanOrEqual(500)
})
