// "[COMPLETAR: …]" markers: data the proposal needs that no source provided
// (the AI writes them instead of inventing a value). Pure, unit-tested.

const MARKER = /\[COMPLETAR:\s*([^\]]*?)\s*\]/gi

/** The labels of the markers in the text, once each, in order of appearance. */
export function completionMarkers(text: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const match of text.matchAll(MARKER)) {
    const label = match[1].trim() || 'dato'
    const key = label.toLocaleLowerCase('es')
    if (seen.has(key)) continue
    seen.add(key)
    out.push(label)
  }
  return out
}

export interface TextSegment {
  text: string
  marker: boolean
}

/** A line split into plain text and markers (for highlighting them in Word). */
export function splitMarkers(line: string): TextSegment[] {
  const out: TextSegment[] = []
  let last = 0
  for (const match of line.matchAll(MARKER)) {
    const start = match.index ?? 0
    if (start > last) out.push({ text: line.slice(last, start), marker: false })
    out.push({ text: match[0], marker: true })
    last = start + match[0].length
  }
  if (last < line.length) out.push({ text: line.slice(last), marker: false })
  return out
}
