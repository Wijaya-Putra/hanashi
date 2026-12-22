// No node imports here: the renderer imports this file too.

// What a fact and a partner fact share: a stable id, one English line, and the Japanese words it came from.
export type Remembered = { id: string; text: string; quote: string }

// One fact about the user, and how many sessions with talk passed since it was learned.
export type Fact = Remembered & { sessions: number }

// One line the partner said about itself. Never a fact about the user: the two lists stay apart.
export type PartnerFact = Remembered

export const CONFIRM_SESSIONS = 3 // a fact stays unconfirmed until this many new sessions pass
