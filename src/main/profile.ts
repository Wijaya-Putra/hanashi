import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import type { Fact } from './fact'

// The profile file is the one place facts are read and written: { "facts": Fact[] }, oldest first.
// Facts from older files get an id here.
export function loadProfile(file: string): Fact[] {
  const facts = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf-8')) as { facts: Fact[] }).facts : []
  return facts.map((f) => ({ ...f, id: f.id ?? randomUUID() }))
}

export function saveProfile(file: string, facts: Fact[]) {
  writeFileSync(file, JSON.stringify({ facts }, null, 2))
}
