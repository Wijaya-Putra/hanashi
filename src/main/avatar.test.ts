import { expect, test } from 'vitest'
import { fittingImages } from './avatar'

const ALL = { listening: 'l.png', thinking: 't.png', speaking: 's.png', muted: 'm.png', waking: 'w.png', happy: 'h.png' }

test('each state shows its own image', () => {
  expect((['listening', 'thinking', 'speaking', 'muted', 'waking'] as const).map((s) => fittingImages(ALL, s)[0])).toEqual(['l.png', 't.png', 's.png', 'm.png', 'w.png'])
})

test('a state without an image uses the Listening image, and so does the panel without a session', () => {
  expect(fittingImages({ listening: 'l.png' }, 'muted')).toEqual(['l.png'])
  expect(fittingImages(ALL)[0]).toBe('l.png')
})

test('the mood changes the Speaking image only; a mood without an image uses the Speaking image', () => {
  expect(fittingImages(ALL, 'speaking', 'happy')).toEqual(['h.png', 's.png', 'l.png'])
  expect(fittingImages(ALL, 'speaking', 'sad')[0]).toBe('s.png')
  expect(fittingImages(ALL, 'speaking', 'normal')[0]).toBe('s.png')
  expect(fittingImages(ALL, 'thinking', 'happy')[0]).toBe('t.png')
})

test('there is no image when the state and Listening have none', () => {
  expect(fittingImages({ thinking: 't.png', happy: 'h.png' }, 'speaking', 'sad')).toEqual([])
})
