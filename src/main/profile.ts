import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import type { Fact, PartnerFact, Remembered } from './fact'

export type Profile = { facts: Fact[]; partnerFacts: PartnerFact[] }

// The profile file is the one place facts are read and written: a Profile, each list oldest first.
// Older files have no partner facts, and their facts can have no id: they get one here.
export function loadProfile(file: string): Profile {
  if (!existsSync(file)) return { facts: [], partnerFacts: [] }
  const { facts, partnerFacts = [] } = JSON.parse(readFileSync(file, 'utf-8')) as { facts: Fact[]; partnerFacts?: PartnerFact[] }
  const withId = <T extends Remembered>(f: T) => ({ ...f, id: f.id ?? randomUUID() })
  return { facts: facts.map(withId), partnerFacts: partnerFacts.map(withId) }
}

export function saveProfile(file: string, { facts, partnerFacts }: Profile) {
  writeFileSync(file, JSON.stringify({ facts, partnerFacts }, null, 2))
}
