// The name of a KeyboardEvent.code on a key cap: "KeyV" is V, "Digit1" is 1, "F2" stays.
export const keyLabel = (code: string) => code.replace(/^(Key|Digit)(?=.$)/, '')
