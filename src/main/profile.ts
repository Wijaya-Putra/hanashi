import { existsSync, readFileSync, writeFileSync } from 'node:fs'

// One remembered fact: one English line, the user's own words, and how many sessions started since it was learned.
export type Fact = { text: string; quote: string; sessions: number }

export const CONFIRM_SESSIONS = 3 // a fact stays unconfirmed until this many new sessions pass

// The profile file is the one place facts are read and written: { "facts": Fact[] }, oldest first.
export function loadProfile(file: string): Fact[] {
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf-8')) as { facts: Fact[] }).facts : []
}

export function saveProfile(file: string, facts: Fact[]) {
  writeFileSync(file, JSON.stringify({ facts }, null, 2))
}
