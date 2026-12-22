import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { DEFAULTS, parseSettings, type Settings } from './settings'

// The settings file is the one place settings are read and written. The first load creates it.
export function loadSettings(file: string) {
  if (!existsSync(file)) writeFileSync(file, JSON.stringify(DEFAULTS, null, 2))
  return parseSettings(readFileSync(file, 'utf-8'))
}

// Changes only the given fields. Every other field in the file stays, also one that the app does not know.
export function saveSettings(file: string, changes: Partial<Settings>) {
  let old: unknown = DEFAULTS
  if (existsSync(file)) {
    try {
      old = JSON.parse(readFileSync(file, 'utf-8').replace(/^\uFEFF/, ''))
    } catch {
      old = undefined
    }
    if (!old || typeof old !== 'object' || Array.isArray(old)) {
      copyFileSync(file, `${file}.broken`) // the learner can still get the old text back
      old = DEFAULTS
    }
  }
  writeFileSync(file, JSON.stringify({ ...(old as object), ...changes }, null, 2))
}
