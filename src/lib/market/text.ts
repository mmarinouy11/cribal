// Text helpers shared by the market modules (conditions, measures). Pure.

/** Lower-case, no accents, single spaces. */
export function plainText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * A number as ARCE writes it: "18000", "1.200" (thousands), "1,5" / "0,75"
 * (decimal comma), "1.234,5", "2.5" (decimal point when not a thousands group).
 */
export function parseArceNumber(raw: string): number | null {
  const t = raw.trim()
  if (!/^\d[\d.,]*$/.test(t)) return null
  let n: number
  if (t.includes(',')) n = Number(t.replace(/\./g, '').replace(',', '.'))
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) n = Number(t.replace(/\./g, ''))
  else n = Number(t)
  return Number.isFinite(n) ? n : null
}
