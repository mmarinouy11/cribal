/**
 * Uruguay non-working days for the business-day count.
 *
 * Revisar y extender cada año. Incluye días en que la Administración Pública no
 * abre (Carnaval, Turismo).
 *
 * Dates are civil days ("YYYY-MM-DD", Montevideo calendar). Client-safe (no DB).
 */
export interface UyHoliday {
  /** ISO civil day, "YYYY-MM-DD". */
  date: string
  description: string
}

export const UY_HOLIDAYS: readonly UyHoliday[] = [
  { date: '2026-12-25', description: 'Día de la Familia (Navidad)' },
  { date: '2027-01-01', description: 'Año Nuevo' },
  { date: '2027-02-08', description: 'Carnaval' },
  { date: '2027-02-09', description: 'Carnaval' },
  { date: '2027-03-22', description: 'Semana de Turismo' },
  { date: '2027-03-23', description: 'Semana de Turismo' },
  { date: '2027-03-24', description: 'Semana de Turismo' },
  { date: '2027-03-25', description: 'Semana de Turismo' },
  { date: '2027-03-26', description: 'Semana de Turismo' },
  { date: '2027-05-01', description: 'Día de los Trabajadores' },
  { date: '2027-07-18', description: 'Jura de la Constitución' },
  { date: '2027-08-25', description: 'Declaratoria de la Independencia' },
  { date: '2027-12-25', description: 'Día de la Familia (Navidad)' },
]

const HOLIDAY_KEYS: ReadonlySet<string> = new Set(UY_HOLIDAYS.map((h) => h.date))

const pad = (n: number) => String(n).padStart(2, '0')

/** "YYYY-MM-DD" of a civil day (UTC fields = the Montevideo calendar day). */
export function civilDayKey(day: Date): string {
  return `${day.getUTCFullYear()}-${pad(day.getUTCMonth() + 1)}-${pad(day.getUTCDate())}`
}

/** Whether a civil day is a listed Uruguay holiday. */
export function isUyHoliday(day: Date): boolean {
  return HOLIDAY_KEYS.has(civilDayKey(day))
}

/** Whether a civil day is a business day: Mon–Fri and not a listed holiday. */
export function isUyBusinessDay(day: Date): boolean {
  const wd = day.getUTCDay()
  return wd !== 0 && wd !== 6 && !isUyHoliday(day)
}
