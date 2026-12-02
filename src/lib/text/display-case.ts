// Shared display-only casing: ARCE titles/labels often arrive in ALL CAPS, which
// reads as shouting in the UI. These helpers lower mostly-uppercase text to
// sentence case for display; they never change stored data.

/** Fraction of letters that are uppercase (0 when there are no letters). */
function uppercaseRatio(text: string): number {
  const letters = text.match(/\p{L}/gu)
  if (!letters || letters.length === 0) return 0
  const upper = text.match(/\p{Lu}/gu)
  return (upper?.length ?? 0) / letters.length
}

/** Lowercase everything (es locale) and capitalize the first letter. */
function toSentenceCase(text: string): string {
  const lower = text.toLocaleLowerCase('es')
  return lower.replace(/\p{L}/u, (c) => c.toLocaleUpperCase('es'))
}

/** Convert to sentence case only when the text is mostly uppercase (> 60%). */
export function toDisplayCase(text: string): string {
  return uppercaseRatio(text) > 0.6 ? toSentenceCase(text) : text
}
