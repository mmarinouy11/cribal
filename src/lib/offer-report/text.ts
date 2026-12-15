// MKT3b: text helpers shared by the parser (server) and the views (client).
// Kept apart from parse.ts so client components never pull in the .xlsx reader.

/** Lowercase, no accents, single spaces. */
export function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}
