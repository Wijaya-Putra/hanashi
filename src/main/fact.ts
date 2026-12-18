// No node imports here: the renderer imports this file too.

// One remembered fact: a stable id, one English line, the user's own words, and how many sessions with talk passed since it was learned.
export type Fact = { id: string; text: string; quote: string; sessions: number }

export const CONFIRM_SESSIONS = 3 // a fact stays unconfirmed until this many new sessions pass

// Ids of the new facts (see GLOSSARY.md) after a profile change: the old ones still in the profile, plus the added ones.
export const newFacts = (fresh: string[], facts: Fact[], added: Fact[]) =>
  facts.map((f) => f.id).filter((id) => fresh.includes(id) || added.some((a) => a.id === id))
