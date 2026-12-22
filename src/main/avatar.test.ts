import { expect, test } from 'vitest'
import { expressionFor, fittingImages, motionFor, readModel } from './avatar'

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

const HARU = {
  Version: 3,
  FileReferences: {
    Moc: 'Haru.moc3',
    Textures: ['Haru.2048/texture_00.png'],
    Physics: 'Haru.physics3.json',
    DisplayInfo: 'Haru.cdi3.json',
    Expressions: [{ Name: 'F01', File: 'expressions/F01.exp3.json' }],
    Motions: { Idle: [{ File: 'motions/idle.motion3.json' }], TapBody: [{ File: 'motions/a.motion3.json', Sound: 'sounds/a.wav' }, { File: 'motions/b.motion3.json' }] },
  },
  Groups: [{ Target: 'Parameter', Name: 'EyeBlink', Ids: ['ParamEyeLOpen'] }, { Target: 'Parameter', Name: 'LipSync', Ids: ['ParamA'] }],
}

test('a Live2D model lists its motions, expressions, mouth and the files it needs', () => {
  expect(readModel(HARU)).toEqual({
    motions: [
      { group: 'Idle', no: 0, file: 'motions/idle.motion3.json' },
      { group: 'TapBody', no: 0, file: 'motions/a.motion3.json' },
      { group: 'TapBody', no: 1, file: 'motions/b.motion3.json' },
    ],
    expressions: ['F01'],
    mouth: ['ParamA'],
    files: ['Haru.moc3', 'Haru.2048/texture_00.png', 'Haru.physics3.json', 'expressions/F01.exp3.json', 'motions/idle.motion3.json', 'motions/a.motion3.json', 'motions/b.motion3.json'],
  })
})

test('a model without motions, expressions and mouth group still works, with the usual mouth', () => {
  expect(readModel({ FileReferences: { Moc: 'a.moc3', Textures: ['a.png'] } })).toEqual({ motions: [], expressions: [], mouth: ['ParamMouthOpenY'], files: ['a.moc3', 'a.png'] })
})

test.each([null, 3, {}, { FileReferences: {} }, { FileReferences: { Moc: 'a.moc3' } }, { FileReferences: { Moc: 3, Textures: ['a.png'] } }, { FileReferences: { Moc: 'a.moc3', Textures: ['a.png'], Motions: { Idle: [{}] } } }, { model: 'a.moc', textures: ['a.png'] }])('%j is not a Live2D model', (json) => {
  expect(() => readModel(json)).toThrow('Cubism 3 or newer')
})

test('each state plays its motion; a state without one plays the Listening motion', () => {
  const motions = { listening: { group: 'Idle', no: 0 }, speaking: { group: 'TapBody', no: 1 } }
  expect(motionFor(motions, 'speaking')).toEqual({ group: 'TapBody', no: 1 })
  expect(motionFor(motions, 'thinking')).toEqual({ group: 'Idle', no: 0 })
  expect(motionFor(motions)).toEqual({ group: 'Idle', no: 0 })
  expect(motionFor({}, 'speaking')).toBeUndefined()
})

test('the expression has the name of the mood, in any case and also with the file ending; no match gives the default', () => {
  expect(expressionFor(['Normal', 'Happy'], 'happy')).toBe('Happy')
  expect(expressionFor(['sad.exp3.json', 'happy.exp3'], 'sad')).toBe('sad.exp3.json')
  expect(expressionFor(['F01', 'unhappy'], 'happy')).toBeUndefined()
  expect(expressionFor(['Happy'])).toBeUndefined()
})
