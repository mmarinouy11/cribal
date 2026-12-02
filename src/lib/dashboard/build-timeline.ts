import { opportunityPedido } from '@/lib/opportunities/opportunity-labels'
import { formatClosingDateTime } from '@/lib/dates'
import { getBusinessDaysUntilClosing } from '@/lib/urgency-utils'
import { montevideoParts } from '@/lib/time-montevideo'
import { timelineUrgency, type TimelineUrgency } from './timeline'

// Builds the 14-day model for the dashboard closing timeline on the server, so the
// client component only renders + handles interaction. Day bucketing uses the
// closing's wall-clock date (its UTC fields, Montevideo convention) and the current
// Montevideo day, independent of the viewer's browser timezone.

export interface TimelineRow {
  id: string
  title: string
  organismo: string | null
  description: string | null
  objectDescription: string | null
  closingDate: Date
  score: number
}

export interface TimelineDot {
  id: string
  pedido: string
  organismo: string
  closingLabel: string
  tone: TimelineUrgency
}

export interface TimelineDay {
  key: string
  weekday: string
  dayLabel: string
  isWeekend: boolean
  isToday: boolean
  dots: TimelineDot[]
}

const DAYS_AHEAD = 14
const WEEKDAYS_ES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']

function pad2(value: number): string {
  return value.toString().padStart(2, '0')
}

/** Wall-clock day key "YYYY-MM-DD" of a stored closing date (UTC fields = wall). */
function closingDayKey(closing: Date): string {
  return `${closing.getUTCFullYear()}-${pad2(closing.getUTCMonth() + 1)}-${pad2(closing.getUTCDate())}`
}

export function buildTimelineDays(
  rows: TimelineRow[],
  itemNamesByOpp: Map<string, string[]>,
  now: Date = new Date()
): TimelineDay[] {
  const dotsByDay = new Map<string, TimelineDot[]>()
  for (const row of rows) {
    const key = closingDayKey(row.closingDate)
    const pedido = opportunityPedido(row, itemNamesByOpp.get(row.id))
    const dot: TimelineDot = {
      id: row.id,
      pedido: pedido.text,
      organismo: row.organismo?.trim() || '—',
      closingLabel: formatClosingDateTime(row.closingDate),
      tone: timelineUrgency(getBusinessDaysUntilClosing(row.closingDate, now)),
    }
    const list = dotsByDay.get(key) ?? []
    list.push(dot)
    dotsByDay.set(key, list)
  }

  // 14 columns from the current Montevideo day.
  const today = montevideoParts(now)
  const start = Date.UTC(today.year, today.month, today.day)
  const todayKey = `${today.year}-${pad2(today.month + 1)}-${pad2(today.day)}`

  const days: TimelineDay[] = []
  for (let i = 0; i < DAYS_AHEAD; i++) {
    const d = new Date(start + i * 24 * 60 * 60 * 1000)
    const key = `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`
    const weekdayIndex = d.getUTCDay()
    days.push({
      key,
      weekday: WEEKDAYS_ES[weekdayIndex],
      dayLabel: `${pad2(d.getUTCDate())}/${pad2(d.getUTCMonth() + 1)}`,
      isWeekend: weekdayIndex === 0 || weekdayIndex === 6,
      isToday: key === todayKey,
      dots: dotsByDay.get(key) ?? [],
    })
  }
  return days
}
