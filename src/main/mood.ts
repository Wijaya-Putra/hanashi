// The mood mark: the model starts each reply with one mood in brackets, for example "[happy] いいね！".
export const MOODS = ['normal', 'happy', 'calm', 'sad', 'teasing', 'sleepy'] as const
export type Mood = (typeof MOODS)[number]

export const MOOD_PROMPT =
  '返事の一番最初に、自分の気持ちを [normal] [happy] [calm] [sad] [teasing] [sleepy] から一つだけ選んで、英語のまま書いてください。例：「[happy] いいね！」。そのあとの文には書かないでください。'

// The nearest style for each mood, by its name in AivisSpeech. "normal", no mood and a style the voice lacks use the first style.
const STYLES: Partial<Record<Mood, string>> = { happy: 'あまあま', calm: 'おちつき', sad: 'せつなめ', teasing: 'からかい', sleepy: 'ねむたい' }

export function styleId(styles: { name: string; id: number }[], mood?: Mood) {
  return (styles.find((s) => mood && s.name === STYLES[mood]) ?? styles[0]).id
}

const OPEN = '[\\[［【<＜{｛(（]'
const CLOSE = '[\\]］】>＞}｝)）]'
const INSIDE = '[^\\n\\]］】>＞}｝)）]' // any character between two brackets
const MOOD = `(?<![a-z])(?:${MOODS.join('|')})(?![a-z])`
const START = '^[\\s*_#>`~"\'-]*' // spaces and markdown around a mark

// The start of a reply that can still become a mark: an open bracket, or only English words.
// A Japanese end mark always ends the wait, so the first sentence is never late.
const UNDECIDED = new RegExp(`${START}(?:${OPEN}[^\\n。！？]{0,40}|[a-z][a-z \\t:：=,/"'-]{0,40})?$`, 'i')
const MARKS = [
  `${OPEN}${INSIDE}{0,20}?${MOOD}(?:(?![぀-ヿ一-鿿])${INSIDE}){0,40}${CLOSE}`, // [happy], (Happy!), {"mood": "happy"}
  `${OPEN}(?:\\s*|(?:(?!${CLOSE})[\\x20-\\x7e]){0,20}?[a-z]{3,}(?:(?!${CLOSE})[\\x20-\\x7e]){0,20})${CLOSE}(?!\\()`, // [], [excited], but not a link
  `${OPEN}(?!\\s*[笑泣汗]+\\s*${CLOSE})(?:(?![。！？])${INSIDE}){1,10}${CLOSE}(?!\\()`, // [嬉しい], but not [笑]
  `${OPEN}(?:(?![。！？])${INSIDE}){0,10}?${MOOD}`, // [happy いいね
  `[\\[［【<＜{｛]\\s*[a-z]+(?![a-z]|[^\\]\\n]*\\]\\()`, // [excited いいね
  `(?:mood[\\s:：=]*)?${MOOD}(?![ \\t]+[a-z])`, // happy: いいね, but not "Happy birthday"
  `[a-z]{3,}[ \\t]*(?:[:：\\n]|${CLOSE})`, // Excited: いいね
].map((m) => new RegExp(START + m, 'i'))
MARKS.push(new RegExp(`${START}[a-z]{3,}[ \\t]+(?=[^\\x00-\\x7f])`)) // excited いいね, but not "iPhone いいね"
const REST_OF_MARK = new RegExp(`^(?:[^\\p{L}\\p{N}]*?${CLOSE})*[\\s*_~\`"':：,、.。|/>=-]*`, 'u')
const LATER_MARK = new RegExp(`[\\[［【(（<＜{][ \\t]*/?(?:mood[ \\t]*[:：=][ \\t]*)?${MOOD}[ \\t]*${CLOSE}?|[\\[［【][ \\t]*[a-z]{3,}[ \\t]*[\\]］】](?!\\()`, 'gi')

// Takes the mood off a reply that arrives in parts.
export class MoodReader {
  mood?: Mood
  private start?: string = '' // the start of the reply while it can still be a mark; undefined after that
  private marked = false

  // The text of the reply without the mark, as soon as it is clear what is text.
  add(part: string) {
    if (this.start === undefined) return part
    this.start += part
    return this.take(false)
  }

  // The rest, when no more text comes.
  end() {
    return this.start === undefined ? '' : this.take(true)
  }

  private take(complete: boolean) {
    let text = this.start!
    for (;;) {
      if (this.marked) text = text.replace(REST_OF_MARK, '')
      const undecided = UNDECIDED.test(text) || (this.marked && !/[\p{L}\p{N}]/u.test(text))
      if (undecided && !complete) {
        this.start = text
        return ''
      }
      const mark = MARKS.map((m) => m.exec(text)?.[0]).find(Boolean)
      if (!mark) break
      this.marked = true
      this.mood ??= MOODS.find((m) => new RegExp(`(?<![a-z])${m}(?![a-z])`, 'i').test(mark))
      text = text.slice(mark.length)
    }
    this.start = undefined
    // The reply stopped inside the mark.
    const cut = complete && new RegExp(`${START}(?:${OPEN}|([a-z]+))$`, 'i').exec(text)
    return cut && MOODS.some((m) => m.startsWith((cut[1] ?? '').toLowerCase())) ? '' : text
  }
}

// Removes a mark that the model writes again later in the reply, also when the text ends inside it.
export function removeLaterMarks(text: string) {
  return text.replace(LATER_MARK, '').replace(/[\[［【][ \t]*[a-z]*$/i, '')
}
