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
  expect(parseSettings('{"voice":"まお","pushToTalk":"F2","endOfTurnMs":"long"}')).toEqual({ voice: 'まお', pushToTalk: 'F2', endOfTurnMs: 800, checkInMs: 20000, model: 'gemma4:e4b', furiganaOnStart: false, personality: DEFAULTS.personality })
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

test('the check-in comes after 20 seconds when the file has no check-in time', () => {
  expect(parseSettings('{}').checkInMs).toBe(20000)
})

test.each([5000, 45000, 300000])('reads a check-in time of %d ms', (ms) => {
  expect(parseSettings(`{"checkInMs":${ms}}`).checkInMs).toBe(ms)
})

test.each(['"45000"', 'null', '-1', '0', '4999', '300001', '1e999'])('falls back to 20 seconds for a check-in time of %s', (value) => {
  expect(parseSettings(`{"checkInMs":${value}}`).checkInMs).toBe(20000)
})

test('reads the model; Gemma 4 E4B when missing or bad', () => {
  expect(parseSettings('{"model":"qwen3.5:4b"}').model).toBe('qwen3.5:4b')
  for (const text of ['{}', '{"model":""}', '{"model":3}', '{']) expect(parseSettings(text).model).toBe('gemma4:e4b')
})

test('reads furigana on start; off when missing or bad', () => {
  expect(parseSettings('{"furiganaOnStart":true}').furiganaOnStart).toBe(true)
  for (const text of ['{}', '{"furiganaOnStart":false}', '{"furiganaOnStart":"true"}', '{"furiganaOnStart":1}', '{']) expect(parseSettings(text).furiganaOnStart).toBe(false)
})
