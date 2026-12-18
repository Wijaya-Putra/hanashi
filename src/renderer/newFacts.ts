import type { Fact } from '../main/fact'

// Ids of the new facts (see GLOSSARY.md) after a profile change: the old ones still in the profile, plus the added ones.
export const newFacts = (newFactIds: string[], facts: Fact[], added: Fact[]) =>
  facts.map((f) => f.id).filter((id) => newFactIds.includes(id) || added.some((a) => a.id === id))

// On leaving Memory: a fact learned while Memory was open stays new.
export const leaveMemory = (newFactIds: string[], seenOnOpen: string[]) => newFactIds.filter((id) => !seenOnOpen.includes(id))
