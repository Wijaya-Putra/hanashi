import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { DEFAULTS } from './settings'
import { loadSettings, saveSettings } from './settingsFile'

const newFile = () => join(mkdtempSync(join(tmpdir(), 'settings-')), 'settings.json')

test('the first load writes a file with the defaults', () => {
  const file = newFile()
  expect(loadSettings(file)).toEqual(DEFAULTS)
  expect(JSON.parse(readFileSync(file, 'utf-8'))).toEqual(DEFAULTS)
})

test('a save changes only its own fields, and keeps fields that the app does not know', () => {
  const file = newFile()
  writeFileSync(file, '\uFEFF{"voice":"コハク","endOfTurnMs":1400,"later":{"a":1}}')
  saveSettings(file, { voice: 'まお' })
  expect(JSON.parse(readFileSync(file, 'utf-8'))).toEqual({ voice: 'まお', endOfTurnMs: 1400, later: { a: 1 } })
  expect(loadSettings(file)).toMatchObject({ voice: 'まお', endOfTurnMs: 1400 })
})

test.each(['{"personality":"Name: ユキ",}', '[1]', 'null'])('a save over the broken file %s works, and keeps a copy of the old text', (text) => {
  const file = newFile()
  writeFileSync(file, text)
  saveSettings(file, { voice: 'まお' })
  expect(loadSettings(file)).toEqual({ ...DEFAULTS, voice: 'まお' })
  expect(readFileSync(`${file}.broken`, 'utf-8')).toBe(text)
})

test('a save works when the file is gone', () => {
  const file = newFile()
  saveSettings(file, { personality: 'Name: ユキ' })
  expect(loadSettings(file).personality).toBe('Name: ユキ')
})
