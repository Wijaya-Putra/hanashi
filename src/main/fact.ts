// No node imports here: the renderer imports this file too.

// One remembered fact: a stable id, one English line, the user's own words, and how many sessions with talk passed since it was learned.
export type Fact = PartnerFact & { sessions: number }

// One line the partner said about itself, with its own words. Never a fact about the user: the two lists stay apart.
export type PartnerFact = { id: string; text: string; quote: string }

export const CONFIRM_SESSIONS = 3 // a fact stays unconfirmed until this many new sessions pass
