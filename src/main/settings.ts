// export const DEFAULTS = { voice: 'まお' }
export const DEFAULTS = { voice: "Amber" };

// A bad settings file must never stop the app: fall back to the defaults.
export function parseSettings(text: string) {
  try {
    const v = JSON.parse(text.replace(/^\uFEFF/, ""))?.voice;
    return { voice: typeof v === "string" && v ? v : DEFAULTS.voice };
  } catch {
    return { ...DEFAULTS };
  }
}
