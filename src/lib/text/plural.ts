// Spanish count phrases for e-mails and the app: "1 llamado nuevo",
// "3 llamados nuevos", "0 relevantes". The plural is given explicitly (Spanish
// plurals are not a suffix rule: "gestión" → "gestiones", "nuevo" → "nuevos").

/** The word for a count: `one` for exactly 1, `many` otherwise (0 too). Pure. */
export function pluralWord(n: number, one: string, many: string): string {
  return n === 1 ? one : many
}

/** "1 llamado nuevo" / "2 llamados nuevos" / "0 relevantes". Pure. */
export function plural(n: number, one: string, many: string): string {
  return `${n} ${pluralWord(n, one, many)}`
}
