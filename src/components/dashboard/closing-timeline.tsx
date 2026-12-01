'use client'

import { useState } from 'react'
import Link from 'next/link'
import { cn } from '@/lib/cn'
import { TIMELINE_TONE_COLOR, TIMELINE_LEGEND } from '@/lib/dashboard/timeline'
import type { TimelineDay, TimelineDot } from '@/lib/dashboard/build-timeline'

const MAX_DOTS = 4

function DotCard({ dot }: { dot: TimelineDot }) {
  return (
    <div className="leading-snug">
      <div className="font-medium text-[#0c1e3c]">{dot.pedido}</div>
      <div className="mt-0.5 text-[#64748b]">{dot.organismo}</div>
      <div className="mt-0.5 text-[#94a3b8]">Cierra: {dot.closingLabel}</div>
    </div>
  )
}

/** A single closing dot: links to the ficha, shows an info popover on hover/focus. */
function Dot({ dot }: { dot: TimelineDot }) {
  return (
    <div className="group relative">
      <Link
        href={`/oportunidades/${dot.id}?tab=detalle`}
        aria-label={`${dot.pedido} — cierra ${dot.closingLabel}`}
        className="block h-3 w-3 rounded-full outline-none ring-offset-1 transition-transform hover:scale-125 focus-visible:ring-2 focus-visible:ring-[#0c1e3c]"
        style={{ backgroundColor: TIMELINE_TONE_COLOR[dot.tone] }}
      />
      <div className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-2 hidden w-56 -translate-x-1/2 rounded-lg border border-[#e0f2fe] bg-white p-3 text-xs shadow-lg group-hover:block group-focus-within:block">
        <DotCard dot={dot} />
      </div>
    </div>
  )
}

/** "+N" chip that toggles a popover listing every closing on that day. */
function OverflowDots({ dots }: { dots: TimelineDot[] }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="text-[10px] font-semibold text-[#6b7280] hover:text-[#0c1e3c]"
      >
        +{dots.length}
      </button>
      {open && (
        <div className="absolute bottom-full left-1/2 z-30 mb-2 w-60 -translate-x-1/2 space-y-2 rounded-lg border border-[#e0f2fe] bg-white p-3 text-xs shadow-lg">
          {dots.map((dot) => (
            <Link
              key={dot.id}
              href={`/oportunidades/${dot.id}?tab=detalle`}
              className="flex items-start gap-2 rounded p-1 hover:bg-[#f0f9ff]"
            >
              <span
                className="mt-1 h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: TIMELINE_TONE_COLOR[dot.tone] }}
                aria-hidden
              />
              <DotCard dot={dot} />
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}

export function ClosingTimeline({ days }: { days: TimelineDay[] }) {
  const hasAny = days.some((d) => d.dots.length > 0)

  return (
    <div className="rounded-xl border border-[#e0f2fe] bg-white p-5 shadow-sm">
      <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="text-[11px] font-medium uppercase tracking-[0.6px] text-[#94a3b8]">
          Línea de tiempo de cierres
        </h2>
        <div className="flex flex-wrap gap-3">
          {TIMELINE_LEGEND.map((item) => (
            <span key={item.tone} className="flex items-center gap-1 text-[11px] text-[#94a3b8]">
              <span
                className="inline-block h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: TIMELINE_TONE_COLOR[item.tone] }}
              />
              {item.label}
            </span>
          ))}
        </div>
      </div>

      {!hasAny ? (
        <p className="flex h-6 items-center text-sm text-[#94a3b8]">
          Sin vencimientos próximos en los próximos 14 días
        </p>
      ) : (
        // Edge fade on the right hints at horizontal scroll on narrow viewports.
        <div className="relative">
          <div className="overflow-x-auto pb-1">
            <div
              className="grid min-w-full gap-2"
              style={{ gridTemplateColumns: `repeat(${days.length}, minmax(64px, 1fr))` }}
            >
              {days.map((day) => {
                const visible = day.dots.slice(0, MAX_DOTS)
                const overflow = day.dots.slice(MAX_DOTS)
                return (
                  <div
                    key={day.key}
                    className={cn(
                      'flex flex-col items-center rounded-lg px-1 py-2',
                      day.isWeekend && 'bg-[#f0f9ff]',
                      day.isToday && 'border-l-4 border-[#06b6d4] bg-[#ecfeff]'
                    )}
                  >
                    <div
                      className={cn(
                        'text-xs capitalize',
                        day.isToday ? 'font-bold text-[#0e7490]' : 'text-[#6b7280]'
                      )}
                    >
                      {day.isToday ? 'Hoy' : day.weekday}
                    </div>
                    <div className="text-[11px] text-[#9ca3af]">{day.dayLabel}</div>

                    <div className="mt-2 flex min-h-[24px] flex-wrap items-center justify-center gap-1">
                      {visible.map((dot) => (
                        <Dot key={dot.id} dot={dot} />
                      ))}
                      {overflow.length > 0 && <OverflowDots dots={overflow} />}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
          <div className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-white to-transparent" />
        </div>
      )}
    </div>
  )
}
