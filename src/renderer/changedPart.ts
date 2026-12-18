// The draft card marks only what changed: split both lines into a shared start, the differing middles, and a shared end.
export function changedPart(line: string, fixed: string) {
  const a = Array.from(line)
  const b = Array.from(fixed)
  let s = 0
  while (s < a.length && s < b.length && a[s] === b[s]) s++
  let e = 0
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++
  return {
    start: a.slice(0, s).join(''),
    wrong: a.slice(s, a.length - e).join(''),
    fixed: b.slice(s, b.length - e).join(''),
    end: a.slice(a.length - e).join(''),
  }
}
