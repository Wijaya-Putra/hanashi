// pushToTalk: a KeyboardEvent.code such as "F2". Empty: voice detection alone ends a turn.
// endOfTurnMs: the silence, in milliseconds, after which voice detection ends a turn. Push-to-talk ignores it.
export const DEFAULTS = { voice: "コハク", pushToTalk: "", endOfTurnMs: 800 };

// A bad settings file must never stop the app: fall back to the defaults.
export function parseSettings(text: string) {
  try {
    const s = JSON.parse(text.replace(/^\uFEFF/, ""));
    const str = (v: unknown, d: string) => (typeof v === "string" && v ? v : d);
    const ms = (v: unknown) => (typeof v === "number" && v >= 400 && v <= 5000 ? v : DEFAULTS.endOfTurnMs);
    return { voice: str(s?.voice, DEFAULTS.voice), pushToTalk: str(s?.pushToTalk, DEFAULTS.pushToTalk), endOfTurnMs: ms(s?.endOfTurnMs) };
  } catch {
    return { ...DEFAULTS };
  }
}
