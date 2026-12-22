import { IMAGE_NAME, isMotion, isSlot, MODEL_NAME, STATES, type Avatar, type AvatarImages, type AvatarMotions } from "./avatar";

// pushToTalk: a KeyboardEvent.code such as "F2". Empty: voice detection alone ends a turn.
// endOfTurnMs: the silence, in milliseconds, after which voice detection ends a turn. Push-to-talk ignores it.
// checkInMs: the silence, in milliseconds after the partner stops talking, that brings a check-in, and then a new topic.
// model: a model installed in Ollama; it writes the partner's lines, the cards, the summaries and the facts.
// furiganaOnStart: the ふりがな switch on the Talk screen is on when the app opens.
// personality: who the partner is, the same for every voice.
// avatar: what the partner panel shows. avatarImages: the image file of each state and mood, copied into the avatar folder.
// avatarModel: the .model3.json file of the Live2D model in the avatar folder. avatarMotions: its motion for each state.
export const CHECK_IN_MIN = 5000;
export const CHECK_IN_MAX = 300_000;
export const PERSONALITY_LIMIT = 500; // characters
const PERSONALITY = `Name: ハル
Age: about the same as the learner
Home: an apartment in Tokyo, Japan
Likes: good food, cooking, video games
Daily life: works on weekdays, tries new ramen shops and plays games with friends on weekends
Character: friendly, cheerful, curious about other people`;
export const DEFAULTS = { voice: "コハク", pushToTalk: "", endOfTurnMs: 800, checkInMs: 20000, model: "gemma4:e4b", furiganaOnStart: false, personality: PERSONALITY, avatar: "placeholder" as Avatar["avatar"], avatarImages: {} as AvatarImages, avatarModel: "", avatarMotions: {} as AvatarMotions };
export type Settings = typeof DEFAULTS;

// A bad settings file must never stop the app: fall back to the defaults.
export function parseSettings(text: string): Settings {
  try {
    const s = JSON.parse(text.replace(/^\uFEFF/, ""));
    const str = (v: unknown, d: string) => (typeof v === "string" && v ? v : d);
    const ms = (v: unknown, min: number, max: number, d: number) => (typeof v === "number" && v >= min && v <= max ? v : d);
    return {
      voice: str(s?.voice, DEFAULTS.voice),
      pushToTalk: str(s?.pushToTalk, DEFAULTS.pushToTalk),
      endOfTurnMs: ms(s?.endOfTurnMs, 400, 5000, DEFAULTS.endOfTurnMs),
      checkInMs: ms(s?.checkInMs, CHECK_IN_MIN, CHECK_IN_MAX, DEFAULTS.checkInMs),
      model: str(s?.model, DEFAULTS.model),
      furiganaOnStart: s?.furiganaOnStart === true,
      personality: str(s?.personality, "").trim().slice(0, PERSONALITY_LIMIT) || DEFAULTS.personality,
      avatar: s?.avatar === "images" || s?.avatar === "live2d" ? s.avatar : DEFAULTS.avatar,
      avatarImages: Object.fromEntries(Object.entries(s?.avatarImages ?? {}).filter(([slot, name]) => isSlot(slot) && typeof name === "string" && IMAGE_NAME.test(name))),
      avatarModel: typeof s?.avatarModel === "string" && MODEL_NAME.test(s.avatarModel) ? s.avatarModel : "",
      avatarMotions: Object.fromEntries(Object.entries(s?.avatarMotions ?? {}).filter(([state, motion]) => STATES.some((known) => known === state) && isMotion(motion))),
    };
  } catch {
    return { ...DEFAULTS };
  }
}
