// No node imports here: the renderer imports this file too.

// One remembered fact: a stable id, one English line, the user's own words, and how many sessions with talk passed since it was learned.
export type Fact = { id: string; text: string; quote: string; sessions: number }

export const CONFIRM_SESSIONS = 3 // a fact stays unconfirmed until this many new sessions pass
