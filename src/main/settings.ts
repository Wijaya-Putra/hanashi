// pushToTalk: a KeyboardEvent.code such as "F2". Empty: voice detection alone ends a turn.
// endOfTurnMs: the silence, in milliseconds, after which voice detection ends a turn. Push-to-talk ignores it.
// personality: who the partner is, the same for every voice.
export const PERSONALITY_LIMIT = 500; // characters
const PERSONALITY = `Name: ハル
Age: about the same as the learner
Home: an apartment in Tokyo, Japan
Likes: good food, cooking, video games
Daily life: works on weekdays, tries new ramen shops and plays games with friends on weekends
Character: friendly, cheerful, curious about other people`;
export const DEFAULTS = { voice: "コハク", pushToTalk: "", endOfTurnMs: 800, personality: PERSONALITY };

// A bad settings file must never stop the app: fall back to the defaults.
export function parseSettings(text: string) {
  try {
    const s = JSON.parse(text.replace(/^\uFEFF/, ""));
    const str = (v: unknown, d: string) => (typeof v === "string" && v ? v : d);
    const ms = (v: unknown) => (typeof v === "number" && v >= 400 && v <= 5000 ? v : DEFAULTS.endOfTurnMs);
    const personality = str(s?.personality, "").trim().slice(0, PERSONALITY_LIMIT) || DEFAULTS.personality;
    return { voice: str(s?.voice, DEFAULTS.voice), pushToTalk: str(s?.pushToTalk, DEFAULTS.pushToTalk), endOfTurnMs: ms(s?.endOfTurnMs), personality };
  } catch {
    return { ...DEFAULTS };
  }
}
