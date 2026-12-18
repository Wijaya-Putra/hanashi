import { expect, test } from 'vitest'
import { changedPart } from './changedPart'

test('equal lines have no changed part', () => {
  expect(changedPart('忙しかったです。', '忙しかったです。')).toEqual({ start: '忙しかったです。', wrong: '', fixed: '', end: '' })
})

test('a change in the middle keeps the shared start and end', () => {
  expect(changedPart('忙しいでした。', '忙しかったです。')).toEqual({ start: '忙し', wrong: 'いでした', fixed: 'かったです', end: '。' })
  expect(changedPart('五人がいました。', '五人いました。')).toEqual({ start: '五人', wrong: 'が', fixed: '', end: 'いました。' })
})

test('a change at the start', () => {
  expect(changedPart('私は学生です。', '僕は学生です。')).toEqual({ start: '', wrong: '私', fixed: '僕', end: 'は学生です。' })
})

test('a change at the end', () => {
  expect(changedPart('学生です', '学生です。')).toEqual({ start: '学生です', wrong: '', fixed: '。', end: '' })
})

test('a fully different line is all changed', () => {
  expect(changedPart('はい', 'いいえ')).toEqual({ start: '', wrong: 'はい', fixed: 'いいえ', end: '' })
})

test('the shared end does not overlap the shared start', () => {
  expect(changedPart('ああ', 'あああ')).toEqual({ start: 'ああ', wrong: '', fixed: 'あ', end: '' })
})
