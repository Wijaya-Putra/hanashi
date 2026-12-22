// pushToTalk: a KeyboardEvent.code such as "F2". Empty: voice detection alone ends a turn.
// endOfTurnMs: the silence, in milliseconds, after which voice detection ends a turn. Push-to-talk ignores it.
// checkInMs: the silence, in milliseconds after the partner stops talking, that brings a check-in, and then a new topic.
export const DEFAULTS = { voice: "コハク", pushToTalk: "", endOfTurnMs: 800, checkInMs: 20000 };

// A bad settings file must never stop the app: fall back to the defaults.
export function parseSettings(text: string) {
  try {
    const s = JSON.parse(text.replace(/^\uFEFF/, ""));
    const str = (v: unknown, d: string) => (typeof v === "string" && v ? v : d);
    const ms = (v: unknown, min: number, max: number, d: number) => (typeof v === "number" && v >= min && v <= max ? v : d);
    return {
      voice: str(s?.voice, DEFAULTS.voice),
      pushToTalk: str(s?.pushToTalk, DEFAULTS.pushToTalk),
      endOfTurnMs: ms(s?.endOfTurnMs, 400, 5000, DEFAULTS.endOfTurnMs),
      checkInMs: ms(s?.checkInMs, 5000, 300_000, DEFAULTS.checkInMs),
    };
  } catch {
    return { ...DEFAULTS };
  }
}
