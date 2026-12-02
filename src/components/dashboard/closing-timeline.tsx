'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { cn } from '@/lib/cn'
import { URGENCY_META, URGENCY_LEGEND } from '@/lib/urgency-utils'
import type { TimelineDay, TimelineDot } from '@/lib/dashboard/build-timeline'

const MAX_DOTS = 4
// Below-the-dot by default so the popover never covers the day header labels;
// flips above only when there isn't this much room beneath the anchor.
const POPOVER_ROOM = 170

interface PopoverPosition {
  left: number
  top: number
  placement: 'below' | 'above'
}

/**
 * Anchored popover shown on hover/focus. Uses fixed positioning (computed from the
 * anchor's rect) so it escapes the timeline's horizontal-scroll clipping, opens
 * below the dot, flips above when there is no room, and closes on Escape.
 */
function useAnchoredPopover() {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<PopoverPosition | null>(null)
  const anchorRef = useRef<HTMLElement | null>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const openNow = useCallback(() => {
    if (closeTimer.current) clearTimeout(closeTimer.current)
    setOpen(true)
  }, [])

  const closeSoon = useCallback(() => {
    if (closeTimer.current) clearTimeout(closeTimer.current)
    closeTimer.current = setTimeout(() => setOpen(false), 120)
  }, [])

  useLayoutEffect(() => {
    if (!open || !anchorRef.current) return
    const r = anchorRef.current.getBoundingClientRect()
    const below = window.innerHeight - r.bottom >= POPOVER_ROOM
    setPos({
      left: r.left + r.width / 2,
      top: below ? r.bottom + 8 : r.top - 8,
      placement: below ? 'below' : 'above',
    })
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        anchorRef.current?.blur()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  return { open, pos, anchorRef, openNow, closeSoon }
}

/** The small arrow that points from the popover to the dot. */
function PopoverArrow({ placement }: { placement: 'below' | 'above' }) {
  return (
    <span
      aria-hidden
      className={cn(
        'absolute left-1/2 h-2.5 w-2.5 -translate-x-1/2 rotate-45 border-[#e0f2fe] bg-white',
        placement === 'below' ? '-top-[5px] border-l border-t' : '-bottom-[5px] border-b border-r'
      )}
    />
  )
}

function DotCard({ dot }: { dot: TimelineDot }) {
  return (
    <div className="leading-snug">
      <div className="truncate font-semibold text-[#0c1e3c]" title={dot.pedido}>
        {dot.pedido}
      </div>
      <div className="mt-0.5 text-[#64748b]">{dot.organismo}</div>
      <div className="mt-0.5 text-[#94a3b8]">Cierra: {dot.closingLabel}</div>
      <Link
        href={`/oportunidades/${dot.id}?tab=detalle`}
        className="mt-1.5 inline-block font-medium text-[#06b6d4] hover:underline"
      >
        Ver oportunidad →
      </Link>
    </div>
  )
}

/** A single closing dot: links to the ficha, shows an info popover on hover/focus. */
function Dot({ dot }: { dot: TimelineDot }) {
  const { open, pos, anchorRef, openNow, closeSoon } = useAnchoredPopover()
  return (
    <>
      <Link
        ref={anchorRef as React.Ref<HTMLAnchorElement>}
        href={`/oportunidades/${dot.id}?tab=detalle`}
        aria-label={`${dot.pedido} — cierra ${dot.closingLabel}`}
        onMouseEnter={openNow}
        onMouseLeave={closeSoon}
        onFocus={openNow}
        onBlur={closeSoon}
        className="block h-3 w-3 rounded-full outline-none ring-offset-1 transition-transform hover:scale-125 focus-visible:ring-2 focus-visible:ring-[#0c1e3c]"
        style={{ backgroundColor: URGENCY_META[dot.tone].color }}
      />
      {open && pos && (
        <div
          role="tooltip"
          onMouseEnter={openNow}
          onMouseLeave={closeSoon}
          onFocus={openNow}
          onBlur={closeSoon}
          style={{
            position: 'fixed',
            left: pos.left,
            top: pos.top,
            transform: pos.placement === 'below' ? 'translateX(-50%)' : 'translate(-50%, -100%)',
          }}
          className="z-50 w-60 rounded-lg border border-[#e0f2fe] bg-white p-3 text-xs shadow-lg"
        >
          <PopoverArrow placement={pos.placement} />
          <DotCard dot={dot} />
        </div>
      )}
    </>
  )
}

/** "+N" chip that opens a popover listing every closing on that day. */
function OverflowDots({ dots }: { dots: TimelineDot[] }) {
  const { open, pos, anchorRef, openNow, closeSoon } = useAnchoredPopover()
  return (
    <>
      <button
        ref={anchorRef as React.Ref<HTMLButtonElement>}
        type="button"
        aria-expanded={open}
        onMouseEnter={openNow}
        onMouseLeave={closeSoon}
        onFocus={openNow}
        onBlur={closeSoon}
        className="rounded text-[10px] font-semibold text-[#6b7280] outline-none hover:text-[#0c1e3c] focus-visible:ring-2 focus-visible:ring-[#0c1e3c]"
      >
        +{dots.length}
      </button>
      {open && pos && (
        <div
          role="tooltip"
          onMouseEnter={openNow}
          onMouseLeave={closeSoon}
          onFocus={openNow}
          onBlur={closeSoon}
          style={{
            position: 'fixed',
            left: pos.left,
            top: pos.top,
            transform: pos.placement === 'below' ? 'translateX(-50%)' : 'translate(-50%, -100%)',
          }}
          className="z-50 max-h-72 w-64 space-y-2 overflow-y-auto rounded-lg border border-[#e0f2fe] bg-white p-3 text-xs shadow-lg"
        >
          <PopoverArrow placement={pos.placement} />
          {dots.map((dot) => (
            <Link
              key={dot.id}
              href={`/oportunidades/${dot.id}?tab=detalle`}
              className="flex items-start gap-2 rounded p-1 hover:bg-[#f0f9ff]"
            >
              <span
                className="mt-1 h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: URGENCY_META[dot.tone].color }}
                aria-hidden
              />
              <div className="leading-snug">
                <div className="truncate font-semibold text-[#0c1e3c]" title={dot.pedido}>
                  {dot.pedido}
                </div>
                <div className="mt-0.5 text-[#94a3b8]">Cierra: {dot.closingLabel}</div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </>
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
          {URGENCY_LEGEND.map((key) => (
            <span key={key} className="flex items-center gap-1 text-[11px] text-[#94a3b8]">
              <span
                className="inline-block h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: URGENCY_META[key].color }}
              />
              {URGENCY_META[key].legend}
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
