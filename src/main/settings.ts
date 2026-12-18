// pushToTalk: a KeyboardEvent.code such as "F2". Empty: voice detection alone ends a turn.
export const DEFAULTS = { voice: "コハク", pushToTalk: "" };

// A bad settings file must never stop the app: fall back to the defaults.
export function parseSettings(text: string) {
  try {
    const s = JSON.parse(text.replace(/^\uFEFF/, ""));
    const str = (v: unknown, d: string) => (typeof v === "string" && v ? v : d);
    return { voice: str(s?.voice, DEFAULTS.voice), pushToTalk: str(s?.pushToTalk, DEFAULTS.pushToTalk) };
  } catch {
    return { ...DEFAULTS };
  }
}
